(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const picked = {FE:null,RA:null,CSV:null};
  let matchData = null;
  let analysisReady = false;
  const HISTORY_KEY = "feuilles-emargement-history-v2";
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const status = (id,message,error=false) => { const el=$(id); if(!el)return; el.textContent=message; el.classList.toggle("error",error); };
  const fullName = c => [c?.prenom,c?.nom].filter(Boolean).join(" ").trim();
  const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value||"").trim());

  async function loadBailleurs(){
    const select=$("bailleur"), client=window.feSupabase;
    if(!client||!select)return;
    const {data,error}=await client.from("bailleurs").select("id,nom").eq("actif",true).order("nom");
    select.innerHTML='<option value="">Bailleur détecté automatiquement</option>';
    if(error||!data){$("bailleurStatus").textContent="Liste des bailleurs indisponible.";return;}
    select.innerHTML+=data.map(b=>'<option value="'+escapeHtml(b.id)+'">'+escapeHtml(b.nom)+'</option>').join("");
    $("bailleurStatus").textContent=data.length+" bailleur(s) chargé(s) depuis Supabase.";
  }
  function renderFiles(){
    const count=["FE","RA","CSV"].filter(k=>picked[k]).length;
    $("statFiles").textContent=count+"/3";
    ["FE","RA","CSV"].forEach(k=>{const el=$("name"+k);if(el)el.textContent=picked[k]?.name||"Aucun fichier sélectionné";});
    $("attachmentList").innerHTML=["FE","RA","CSV"].map(k=>"<li>"+(k==="CSV"?"Excel / CSV":k)+" : "+(picked[k]?escapeHtml(picked[k].name):"non sélectionné")+"</li>").join("");
  }
  ["FE","RA","CSV"].forEach(kind=>{
    $("file"+kind)?.addEventListener("change",event=>{
      picked[kind]=event.target.files?.[0]||null; analysisReady=false; matchData=null;
      ["codeResidence","nomResidence","gardienNom","gardienEmail","responsableNom","responsableEmail"].forEach(id=>$(id).value="");
      $("gardienNom").readOnly=true;$("gardienEmail").readOnly=true;
      renderFiles(); status("fileStatus","Fichiers sélectionnés. Lancez l’analyse des deux PDF.");
    });
  });
  async function extractPdfText(file){
    if(!window.pdfjsLib)throw new Error("Le lecteur PDF n’a pas pu être chargé. Actualisez la page.");
    const buffer=await file.arrayBuffer();
    const pdf=await window.pdfjsLib.getDocument({data:buffer}).promise;
    const pages=[];
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo), content=await page.getTextContent();
      pages.push(content.items.map(item=>item.str).join(" "));
    }
    return pages.join("\n");
  }
  function codesFrom(text,filename){
    const found=new Set();
    const patterns=[
      /code\s*(?:du\s*)?site\s*[:#-]?\s*(\d{4})/gi,
      /code\s*(?:de\s*)?(?:la\s*)?résidence\s*[:#-]?\s*(\d{4})/gi,
      /\bsite\s*[:#-]\s*(\d{4})\b/gi,
      /\b(\d{4})\s*[_-]\s*[A-ZÀ-Ü][A-ZÀ-Ü0-9-]*/gi
    ];
    for(const re of patterns){let m;while((m=re.exec(text||""))!==null)found.add(m[1]);}
    if(!found.size){const re=/\b(\d{4})\s*[_-]\s*[A-ZÀ-Ü][A-ZÀ-Ü0-9-]*/gi;let m;while((m=re.exec(filename||""))!==null)found.add(m[1]);}
    return [...found];
  }
  function showContactResult(type,title,detail){
    const el=$("contactStatus"); el.className="notice "+(type==="success"?"":"warning");
    el.innerHTML='<span class="notice-icon">'+(type==="success"?"✓":"!")+'</span><div><strong>'+escapeHtml(title)+'</strong><p>'+escapeHtml(detail)+'</p></div>';
  }
  async function lookupSite(code){
    const client=window.feSupabase;
    if(!client)throw new Error("Connexion à Supabase indisponible.");
    const {data,error}=await client.from("residences")
      .select("id,code_residence,nom,adresse,commune,bailleurs(id,nom),residence_contacts(role_contact,principal,contacts(id,nom,prenom,email,fonction))")
      .eq("code_residence",code).eq("actif",true);
    if(error)throw new Error("Recherche Supabase impossible : "+error.message);
    if(!data?.length)throw new Error("Le code site "+code+" n’existe pas dans le référentiel actif. Aucun e-mail ne sera préparé.");
    if(data.length!==1)throw new Error("Le code site "+code+" correspond à "+data.length+" fiches. Le référentiel doit être corrigé avant toute préparation.");
    const site=data[0], links=site.residence_contacts||[];
    const guardians=links.filter(x=>x.role_contact==="gardien"&&x.contacts).map(x=>x.contacts);
    const managers=links.filter(x=>x.role_contact==="responsable"&&x.contacts).map(x=>x.contacts);
    const gw=guardians.filter(c=>validEmail(c.email)), mw=managers.filter(c=>validEmail(c.email));
    // Le référent/MP est facultatif : si absent ou ambigu, le courriel peut partir au gardien seul.
    const manager = managers.length===1 && mw.length===1 ? mw[0] : null;
    // Si le gardien est absent, ambigu ou sans e-mail valide, laisser l'utilisateur saisir le destinataire.
    const guardian = guardians.length===1 && gw.length===1 ? gw[0] : null;
    return {site,guardian,manager};
  }
  async function applyManualSiteCode(){
    const code=$("codeResidence").value.trim();
    if(!/^\\d{4}$/.test(code))return status("fileStatus","Saisissez un code site composé exactement de 4 chiffres.",true);
    analysisReady=false;matchData=null;
    $("manualSearchBtn").disabled=true;
    status("fileStatus","Recherche manuelle du code site "+code+" dans Supabase…");
    try{
      const result=await lookupSite(code);matchData=result;
      const site=result.site,guardian=result.guardian,manager=result.manager;
      $("codeResidence").value=site.code_residence;$("nomResidence").value=site.nom||"";
      $("gardienNom").value=guardian?fullName(guardian):"";
      $("gardienNom").readOnly=!!guardian;
      $("gardienNom").placeholder=guardian?"Gardien identifié dans Supabase":"Saisissez le nom du gardien (facultatif)";
      $("gardienEmail").value=guardian?.email||"";
      $("gardienEmail").readOnly=!!guardian;
      $("gardienEmail").placeholder=guardian?"Adresse retrouvée dans Supabase":"Saisissez l’adresse e-mail du gardien";
      $("responsableNom").value=manager?fullName(manager)+(manager.fonction?" — "+manager.fonction:""):"";
      $("responsableEmail").value=manager?.email||"";
      const opt=[...$("bailleur").options].find(o=>o.textContent.trim()===site.bailleurs?.nom);if(opt)$("bailleur").value=opt.value;
      $("mailSubject").value="Transmission des feuilles d’émargement – "+site.code_residence+" – "+(site.bailleurs?.nom||"");
      $("mailBody").value="Bonjour"+(guardian&&fullName(guardian)?" "+fullName(guardian):"")+",\\n\\nVeuillez trouver en pièces jointes la feuille d’émargement (FE) ainsi que le rapport d’intervention global (RA) concernant le site "+(site.nom||site.code_residence)+".\\n\\nJe vous souhaite bonne réception.\\n\\nBien cordialement,";
      analysisReady=true;
      showContactResult(guardian?"success":"warning",guardian?(manager?"Site et contacts retrouvés":"Gardien identifié — référent/MP absent"):"Site retrouvé — gardien à saisir",guardian?"Recherche réussie pour "+site.code_residence+". Gardien : "+fullName(guardian)+". Référent/MP : "+(manager?fullName(manager):"non renseigné")+".":"La résidence est retrouvée. Vous pouvez saisir manuellement le gardien et son adresse e-mail.");
      status("fileStatus","Recherche manuelle réussie : site "+site.code_residence+" — "+(site.nom||"")+".");
      $("courriel").scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){
      analysisReady=false;matchData=null;
      showContactResult("error","Recherche manuelle impossible",error.message);
      status("fileStatus",error.message,true);
    }finally{$("manualSearchBtn").disabled=false;}
  }
  $("manualSearchBtn")?.addEventListener("click",applyManualSiteCode);
  async function searchManualSiteCode(){
    const code=$("codeResidence").value.trim();
    if(!/^\d{4}$/.test(code))return status("fileStatus","Saisissez un code site composé exactement de 4 chiffres.",true);
    analysisReady=false;matchData=null;
    $("manualSearchBtn").disabled=true;
    status("fileStatus","Recherche du code site "+code+" dans Supabase…");
    try{
      const result=await lookupSite(code);matchData=result;
      const site=result.site,guardian=result.guardian,manager=result.manager;
      $("codeResidence").value=site.code_residence;
      $("nomResidence").value=site.nom||"";
      $("gardienNom").value=guardian?fullName(guardian):"";
      $("gardienNom").readOnly=!!guardian;
      $("gardienNom").placeholder=guardian?"Gardien identifié dans Supabase":"Saisissez le nom du gardien (facultatif)";
      $("gardienEmail").value=guardian?.email||"";
      $("gardienEmail").readOnly=!!guardian;
      $("gardienEmail").placeholder=guardian?"Adresse retrouvée dans Supabase":"Saisissez l’adresse e-mail du gardien";
      $("responsableNom").value=manager?fullName(manager)+(manager.fonction?" — "+manager.fonction:""):"";
      $("responsableEmail").value=manager?.email||"";
      const opt=[...$("bailleur").options].find(o=>o.textContent.trim()===site.bailleurs?.nom);if(opt)$("bailleur").value=opt.value;
      $("mailSubject").value="Transmission des feuilles d’émargement – "+site.code_residence+" – "+(site.bailleurs?.nom||"");
      $("mailBody").value="Bonjour"+(guardian&&fullName(guardian)?" "+fullName(guardian):"")+",\n\nVeuillez trouver en pièces jointes la feuille d’émargement (FE) ainsi que le rapport d’intervention global (RA) concernant le site "+(site.nom||site.code_residence)+".\n\nJe vous souhaite bonne réception.\n\nBien cordialement,";
      analysisReady=true;
      showContactResult(guardian?"success":"warning",guardian?"Site et contacts retrouvés":"Site retrouvé — gardien à saisir",guardian?"Recherche réussie pour "+site.code_residence+". Gardien : "+fullName(guardian)+". Référent/MP : "+fullName(manager)+".":"La résidence et le référent/MP sont retrouvés. Vous pouvez saisir manuellement le gardien et son adresse e-mail.");
      status("fileStatus","Recherche réussie : site "+site.code_residence+" — "+(site.nom||"")+".");
      $("courriel").scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){
      analysisReady=false;matchData=null;
      showContactResult("error","Recherche manuelle impossible",error.message);
      status("fileStatus",error.message,true);
    }finally{$("manualSearchBtn").disabled=false;}
  }
  $("manualSearchBtn")?.addEventListener("click",searchManualSiteCode);
  $("analyzeBtn")?.addEventListener("click",async()=>{
    analysisReady=false;matchData=null;
    if(!picked.FE||!picked.RA||!picked.CSV)return status("fileStatus","Sélectionnez les trois fichiers obligatoires : FE, RA et Excel ou CSV (.xlsx, .xls ou .csv).",true);
    if(!/\.pdf$/i.test(picked.FE.name)||!/\.pdf$/i.test(picked.RA.name))return status("fileStatus","Les deux documents FE et RA doivent être au format PDF.",true);
      if(!/\.(xlsx|xls|csv)$/i.test(picked.CSV.name))return status("fileStatus","Le troisième fichier doit être un fichier .xlsx, .xls ou .csv.",true);
    $("analyzeBtn").disabled=true;status("fileStatus","Lecture du code site dans le FE et le RA…");
    try{
      const texts=await Promise.all([extractPdfText(picked.FE),extractPdfText(picked.RA)]);
      const feCodes=codesFrom(texts[0],picked.FE.name),raCodes=codesFrom(texts[1],picked.RA.name);
      if(feCodes.length!==1)throw new Error("Impossible d’identifier un code site unique dans le FE (codes détectés : "+(feCodes.join(", ")||"aucun")+").");
      if(raCodes.length!==1)throw new Error("Impossible d’identifier un code site unique dans le RA (codes détectés : "+(raCodes.join(", ")||"aucun")+").");
      if(feCodes[0]!==raCodes[0])throw new Error("Les codes site ne correspondent pas : FE = "+feCodes[0]+", RA = "+raCodes[0]+".");
      status("fileStatus","Code site "+feCodes[0]+" trouvé dans les deux PDF. Recherche du gardien et du référent/MP…");
      const result=await lookupSite(feCodes[0]);matchData=result;
      const site=result.site,guardian=result.guardian,manager=result.manager;
      $("codeResidence").value=site.code_residence;$("nomResidence").value=site.nom||"";
      $("gardienNom").value=guardian?fullName(guardian):"";
      $("gardienNom").readOnly=!!guardian;
      $("gardienNom").placeholder=guardian?"Gardien identifié dans Supabase":"Saisissez le nom du gardien (facultatif)";
      $("gardienEmail").value=guardian?.email||"";
      $("gardienEmail").readOnly=!!guardian;
      $("gardienEmail").placeholder=guardian?"Adresse retrouvée dans Supabase":"Saisissez l’adresse e-mail du gardien";
      $("responsableNom").value=manager?fullName(manager)+(manager.fonction?" — "+manager.fonction:""):"";
      $("responsableEmail").value=manager?.email||"";
      const opt=[...$("bailleur").options].find(o=>o.textContent.trim()===site.bailleurs?.nom);if(opt)$("bailleur").value=opt.value;
      $("mailSubject").value="Transmission des feuilles d’émargement – "+site.code_residence+" – "+(site.bailleurs?.nom||"");
      $("mailBody").value="Bonjour"+(guardian&&fullName(guardian)?" "+fullName(guardian):"")+",\n\nVeuillez trouver en pièces jointes la feuille d’émargement (FE) ainsi que le rapport d’intervention global (RA) concernant le site "+(site.nom||site.code_residence)+".\n\nJe vous souhaite bonne réception.\n\nBien cordialement,";
      analysisReady=true;
      if(guardian){
        showContactResult("success",manager?"Destinataires identifiés dans Supabase":"Gardien identifié — référent/MP absent","Site : "+(site.nom||site.code_residence)+". Gardien : "+fullName(guardian)+". Référent/MP : "+(manager?fullName(manager):"non renseigné")+".");
      }else{
        showContactResult("warning","Gardien non identifié automatiquement","Le site est reconnu et le référent/MP a été retrouvé. Saisissez manuellement l’adresse e-mail du gardien dans le champ prévu, puis téléchargez le brouillon Outlook.");
      }
      status("fileStatus","Analyse réussie : code "+feCodes[0]+" confirmé dans le FE et le RA.");
      $("courriel").scrollIntoView({behavior:"smooth",block:"start"});
    }catch(error){showContactResult("error","Préparation bloquée",error.message);status("fileStatus",error.message,true);}
    finally{$("analyzeBtn").disabled=false;}
  });
  function encodedHeader(value){
    const bytes=new TextEncoder().encode(value);let binary="";
    bytes.forEach(b=>binary+=String.fromCharCode(b));
    return "=?UTF-8?B?"+btoa(binary)+"?=";
  }
  function safeFilename(name){return String(name).replace(/[\r\n"]/g,"_").replace(/[^\w.\-() àâäéèêëïîôöùûüÿç]/gi,"_");}
  function toBase64(bytes){
    let binary="";const chunk=0x8000;
    for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));
    return btoa(binary).replace(/.{1,76}/g,"$&\r\n").trim();
  }
  async function buildEml(){
    const boundary="----FE-"+crypto.randomUUID().replace(/-/g,"");
    const alternativeBoundary="----FE-ALT-"+crypto.randomUUID().replace(/-/g,"");
    const plainBody=$("mailBody").value.replace(/\r?\n/g,"\r\n");
    const htmlBody='<!doctype html><html><head><meta charset="UTF-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:11pt;color:#222;line-height:1.5;"><div>'+escapeHtml($("mailBody").value).replace(/\r?\n/g,"<br>")+'</div></body></html>';
    const parts=["X-Unsent: 1","From: contact@bhp3d.fr","Reply-To: contact@bhp3d.fr","To: "+$("gardienEmail").value.trim(),"Cc: "+$("responsableEmail").value.trim(),"Bcc: cbelo@bhp3d.fr","Subject: "+encodedHeader($("mailSubject").value.trim()),
      "MIME-Version: 1.0",'Content-Type: multipart/mixed; boundary="'+boundary+'"',"","--"+boundary,
      'Content-Type: multipart/alternative; boundary="'+alternativeBoundary+'"',"",
      "--"+alternativeBoundary,'Content-Type: text/plain; charset="UTF-8"',"Content-Transfer-Encoding: 8bit","",plainBody,"",
      "--"+alternativeBoundary,'Content-Type: text/html; charset="UTF-8"',"Content-Transfer-Encoding: 8bit","",htmlBody,"",
      "--"+alternativeBoundary+"--",""];
    const attachments=[picked.FE,picked.RA,picked.CSV];
    for(const file of attachments){
      const bytes=new Uint8Array(await file.arrayBuffer()),filename=safeFilename(file.name);
      const lowerName=filename.toLowerCase();
      const mime=file.type||(lowerName.endsWith(".pdf")?"application/pdf":(lowerName.endsWith(".xlsx")?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":(lowerName.endsWith(".csv")?"text/csv":"application/vnd.ms-excel")));
      parts.push("--"+boundary,"Content-Type: "+mime+'; name="'+filename+'"',"Content-Transfer-Encoding: base64",
        'Content-Disposition: attachment; filename="'+filename+'"',"",toBase64(bytes),"");
    }
    parts.push("--"+boundary+"--","");
    return parts.join("\r\n");
  }
  $("prepareBtn")?.addEventListener("click",async()=>{
    if(!analysisReady||!matchData)return status("mailStatus","Analysez d’abord les deux PDF et confirmez les destinataires.",true);
    if(!picked.FE||!picked.RA||!picked.CSV)return status("mailStatus","Les trois pièces jointes sont obligatoires : FE, RA et fichier Excel ou CSV.",true);
    const guardianEmail=$("gardienEmail").value.trim(), managerEmail=$("responsableEmail").value.trim();
    if(!validEmail(guardianEmail))return status("mailStatus","Saisissez une adresse e-mail valide pour le gardien avant de créer le brouillon.",true);
    if(managerEmail && !validEmail(managerEmail))return status("mailStatus","L’adresse e-mail du référent/MP n’est pas valide. Corrigez-la ou laissez le champ vide.",true);
    $("prepareBtn").disabled=true;status("mailStatus","Création du fichier de brouillon Outlook avec les pièces jointes…");
    try{
      const blob=new Blob([await buildEml()],{type:"message/rfc822;charset=utf-8"});
      const url=URL.createObjectURL(blob),link=document.createElement("a");
      link.href=url;link.download="Brouillon_"+matchData.site.code_residence+"_FE_RA.eml";
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      status("mailStatus","Brouillon .eml téléchargé avec le gardien en destinataire, le référent/MP en copie et les PDF joints. Ouvrez-le dans Outlook, vérifiez puis envoyez manuellement.");
    }catch(error){status("mailStatus","Impossible de créer le brouillon : "+error.message,true);}
    finally{$("prepareBtn").disabled=false;}
  });
  const readHistory=()=>{try{return JSON.parse(localStorage.getItem(HISTORY_KEY)||"[]");}catch{return[];}};
  function renderHistory(){
    const items=readHistory();$("statHistory").textContent=items.length;
    $("historyList").innerHTML=items.length?items.map(item=>'<article class="history-item"><div><strong>'+escapeHtml(item.code)+" — "+escapeHtml(item.site)+'</strong><small>'+escapeHtml(item.bailleur)+" · "+escapeHtml(item.date)+'</small><small>Gardien : '+escapeHtml(item.gardien)+" · Référent/MP : "+escapeHtml(item.manager)+'</small></div></article>').join(""):'<p class="empty-state">Aucun dossier enregistré.</p>';
  }
  $("saveBtn")?.addEventListener("click",()=>{
    if(!analysisReady||!matchData)return status("mailStatus","Aucune préparation valide à enregistrer. Analysez d’abord les PDF.",true);
    const item={date:new Date().toLocaleString("fr-FR"),code:matchData.site.code_residence,site:matchData.site.nom||"",bailleur:matchData.site.bailleurs?.nom||"",gardien:fullName(matchData.guardian),manager:fullName(matchData.manager)};
    const items=readHistory();items.unshift(item);localStorage.setItem(HISTORY_KEY,JSON.stringify(items.slice(0,50)));renderHistory();
    status("mailStatus","Préparation enregistrée dans l’historique de cet appareil.");
  });
  renderFiles();renderHistory();loadBailleurs();
})();