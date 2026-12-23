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
  // Conserver les zéros initiaux : certains bailleurs utilisent des codes sur 4 chiffres (ex. 0404).
  function normalizeSiteCode(value){
    return String(value??"").trim();
  }
  function siteCodeVariants(value,bailleurName){
    const raw=normalizeSiteCode(value);
    const variants=[raw];
    // Recherche exacte et variante sur 4 chiffres, sans retirer les zéros déjà présents.
    if(raw.length<=4 && /^[0-9]+$/.test(raw))variants.push(raw.padStart(4,"0"));
    // RLF stocke ses codes avec le suffixe _RLF (ex. 9948_RLF).
    const normalizedBailleur=String(bailleurName??"").normalize("NFD").replace(/[\\u0300-\\u036f]/g,"").trim().toUpperCase();
    if(normalizedBailleur==="RLF"){
      [...variants].forEach(code=>variants.push(code+"_RLF"));
    }
    return [...new Set(variants)].filter(Boolean);
  }
  function codesFrom(text,filename){
    const found=new Set();
    const patterns=[
      /code\s*(?:du\s*)?site\s*[:#-]?\s*(\d{1,6})(?!\d)/gi,
      /code\s*(?:de\s*)?(?:la\s*)?résidence\s*[:#-]?\s*(\d{1,6})(?!\d)/gi,
      /\bsite\s*[:#-]\s*(\d{1,6})(?!\d)/gi,
      /\b(\d{1,6})\s*[_-]\s*[A-ZÀ-Ü][A-ZÀ-Ü0-9-]*/gi
    ];
    for(const re of patterns){let m;while((m=re.exec(text||""))!==null)found.add(normalizeSiteCode(m[1]));}
    if(!found.size){const re=/\b(\d{1,6})\s*[_-]\s*[A-ZÀ-Ü][A-ZÀ-Ü0-9-]*/gi;let m;while((m=re.exec(filename||""))!==null)found.add(normalizeSiteCode(m[1]));}
    return [...found];
  }
  function showContactResult(type,title,detail){
    const el=$("contactStatus"); el.className="notice "+(type==="success"?"":"warning");
    el.innerHTML='<span class="notice-icon">'+(type==="success"?"✓":"!")+'</span><div><strong>'+escapeHtml(title)+'</strong><p>'+escapeHtml(detail)+'</p></div>';
  }
  async function chooseResidence(candidates,code){
    const el=$("contactStatus");
    if(!el)throw new Error("Zone de sélection des résidences indisponible.");
    status("fileStatus","Le code "+code+" correspond à "+candidates.length+" résidences. Choisissez celle qui correspond à vos documents dans la liste affichée ci-dessous.");
    el.className="notice warning";
    el.innerHTML='<span class="notice-icon">!</span><div><strong>Choix obligatoire : '+candidates.length+' résidences correspondent au code '+escapeHtml(code)+'</strong><p>Comparez le nom, l’adresse et la commune. Aucun gardien, référent ou e-mail ne sera chargé avant votre confirmation.</p><label for="siteCandidateSelect">Sélectionnez la bonne résidence</label><select id="siteCandidateSelect" style="display:block;width:100%;margin:10px 0"><option value="">— Choisir une résidence —</option>'+candidates.map((s,i)=>'<option value="'+i+'">'+escapeHtml([s.nom,s.adresse,s.commune].filter(Boolean).join(" — ")||("Résidence "+s.code_residence))+'</option>').join("")+'</select><button class="btn btn-primary" id="confirmSiteCandidate" type="button" disabled>Confirmer la résidence</button> <button class="btn btn-secondary" id="cancelSiteCandidate" type="button">Annuler</button></div>';
    el.scrollIntoView({behavior:"smooth",block:"center"});
    const select=$("siteCandidateSelect"),button=$("confirmSiteCandidate"),cancel=$("cancelSiteCandidate");
    select.addEventListener("change",()=>{button.disabled=select.value==="";});
    return new Promise((resolve,reject)=>{
      button.addEventListener("click",()=>{const chosen=candidates[Number(select.value)];if(chosen)resolve(chosen);});
      cancel.addEventListener("click",()=>reject(new Error("Sélection annulée. Aucun e-mail n’a été préparé.")));
    });
  }
  // Compare les codes numériques sur 4 chiffres, même si le référentiel contient encore
  // des formes historiques comme 06_JEAN_JAURES ou 9948_RLF.
  function canonicalNumericSiteCode(value){
    const raw=String(value??"").trim();
    const match=raw.match(/^(\d+)(?:_|$)/);
    if(!match)return "";
    const digits=match[1];
    return digits.length<=4?digits.padStart(4,"0"):digits;
  }
  async function lookupSite(code){
    const client=window.feSupabase, bailleurId=$("bailleur")?.value;
    if(!client)throw new Error("Connexion à Supabase indisponible.");
    if(!bailleurId)throw new Error("Sélectionnez le bailleur avant de rechercher le code site. Le code seul ne permet pas d’identifier une résidence.");
    const selectedBailleurName=$("bailleur")?.selectedOptions?.[0]?.textContent?.trim()||"";
    const targetCode=canonicalNumericSiteCode(code);
    if(!targetCode)throw new Error("Le code site doit être numérique.");
    const diagnostic="Diagnostic recherche — code saisi : "+code+
      " | code normalisé : "+targetCode+
      " | bailleur sélectionné : "+(selectedBailleurName||"(vide)")+
      " | identifiant bailleur : "+bailleurId;
    // On lit uniquement les résidences actives du bailleur choisi, puis on compare
    // les codes normalisés côté navigateur. Cela évite les échecs de correspondance
    // exacte entre 6, 06, 0006 et les anciens codes du type 06_NOM.
    const {data,error}=await client.from("residences")
      .select("id,code_residence,nom,adresse,commune,bailleurs(id,nom),residence_contacts(role_contact,principal,contacts(id,nom,prenom,email,fonction))")
      .eq("bailleur_id",bailleurId).eq("actif",true);
    if(error){
      console.error(diagnostic,"Erreur Supabase :",error);
      throw new Error("Recherche Supabase impossible : "+error.message+". "+diagnostic);
    }
    const candidates=(data||[]).filter(site=>canonicalNumericSiteCode(site.code_residence)===targetCode);
    console.info(diagnostic,"Résultats retournés :",candidates.length);
    if(!candidates.length)throw new Error("Aucune résidence active ne correspond au code "+targetCode+" dans le bailleur sélectionné. Aucun e-mail ne sera préparé. "+diagnostic+" | résultats : 0");
    const site=candidates.length===1?candidates[0]:await chooseResidence(candidates,code);
    const links=site.residence_contacts||[];
    const guardians=[...new Map(links.filter(x=>x.role_contact==="gardien"&&x.contacts).map(x=>[x.contacts.id,x.contacts])).values()];
    const managers=[...new Map(links.filter(x=>x.role_contact==="responsable"&&x.contacts).map(x=>[x.contacts.id,x.contacts])).values()];
    const guardianEmails=[...new Set(guardians.map(c=>String(c.email||"").trim()).filter(validEmail))];
    const managerEmails=[...new Set(managers.map(c=>String(c.email||"").trim()).filter(validEmail))];
    return {site,guardians,managers,guardianEmails,managerEmails};
  }
  async function searchManualSiteCode(){
    const code=$("codeResidence").value.trim();
    if(!/^\d{1,6}$/.test(code))return status("fileStatus","Saisissez un code site composé de 1 à 6 chiffres.",true);
    analysisReady=false;matchData=null;
    $("manualSearchBtn").disabled=true;
    status("fileStatus","Recherche du code site "+code+" dans Supabase…");
    try{
      const result=await lookupSite(code);matchData=result;
      const site=result.site,guardians=result.guardians,managers=result.managers;
      $("codeResidence").value=site.code_residence;
      $("nomResidence").value=site.nom||"";
      $("gardienNom").value=guardians.map(fullName).filter(Boolean).join("; ");
      $("gardienNom").readOnly=guardians.length>0;
      $("gardienNom").placeholder=guardians.length?"Tous les gardiens retrouvés dans Supabase":"Aucun gardien retrouvé";
      $("gardienEmail").value=result.guardianEmails.join("; ");
      $("gardienEmail").readOnly=result.guardianEmails.length>0;
      $("gardienEmail").placeholder=result.guardianEmails.length?"Toutes les adresses e-mail des gardiens":"Saisissez une ou plusieurs adresses e-mail";
      $("responsableNom").value=managers.map(m=>fullName(m)+(m.fonction?" — "+m.fonction:"")).join("; ");
      $("responsableEmail").value=result.managerEmails.join("; ");
      const opt=[...$("bailleur").options].find(o=>o.textContent.trim()===site.bailleurs?.nom);if(opt)$("bailleur").value=opt.value;
      $("mailSubject").value="Transmission des feuilles d’émargement – "+site.code_residence+" – "+(site.bailleurs?.nom||"");
      $("mailBody").value="Bonjour"+("")+",\n\nVeuillez trouver en pièces jointes la feuille d’émargement (FE) ainsi que le rapport d’intervention global (RA) concernant le site "+(site.nom||site.code_residence)+".\n\nJe vous souhaite bonne réception.\n\nBien cordialement,";
      analysisReady=true;
      showContactResult(result.guardianEmails.length?"success":"warning",result.guardianEmails.length?"Site et destinataires retrouvés":"Site retrouvé — gardien sans e-mail",result.guardianEmails.length?"Recherche réussie pour "+site.code_residence+". Gardiens : "+guardians.map(fullName).join(", ")+". Référents : "+(managers.map(fullName).join(", ")||"non renseigné")+".":"La résidence est retrouvée, mais aucun e-mail de gardien valide n’est renseigné. Saisissez les adresses manuellement.");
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
      const site=result.site,guardians=result.guardians,managers=result.managers;
      $("codeResidence").value=site.code_residence;$("nomResidence").value=site.nom||"";
      $("gardienNom").value=guardians.map(fullName).filter(Boolean).join("; ");
      $("gardienNom").readOnly=guardians.length>0;
      $("gardienNom").placeholder=guardians.length?"Tous les gardiens retrouvés dans Supabase":"Aucun gardien retrouvé";
      $("gardienEmail").value=result.guardianEmails.join("; ");
      $("gardienEmail").readOnly=result.guardianEmails.length>0;
      $("gardienEmail").placeholder=result.guardianEmails.length?"Toutes les adresses e-mail des gardiens":"Saisissez une ou plusieurs adresses e-mail";
      $("responsableNom").value=managers.map(m=>fullName(m)+(m.fonction?" — "+m.fonction:"")).join("; ");
      $("responsableEmail").value=result.managerEmails.join("; ");
      const opt=[...$("bailleur").options].find(o=>o.textContent.trim()===site.bailleurs?.nom);if(opt)$("bailleur").value=opt.value;
      $("mailSubject").value="Transmission des feuilles d’émargement – "+site.code_residence+" – "+(site.bailleurs?.nom||"");
      $("mailBody").value="Bonjour"+("")+",\n\nVeuillez trouver en pièces jointes la feuille d’émargement (FE) ainsi que le rapport d’intervention global (RA) concernant le site "+(site.nom||site.code_residence)+".\n\nJe vous souhaite bonne réception.\n\nBien cordialement,";
      analysisReady=true;
      if(result.guardianEmails.length){
        showContactResult("success","Tous les gardiens identifiés dans Supabase","Site : "+(site.nom||site.code_residence)+". Gardiens : "+guardians.map(fullName).join(", ")+". Référents / MP : "+(managers.map(fullName).join(", ")||"non renseigné")+".");
      }else{
        showContactResult("warning","Aucune adresse de gardien valide","Le site est reconnu. Saisissez manuellement toutes les adresses e-mail des gardiens dans le champ prévu.");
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
    const parts=["X-Unsent: 1","From: contact@bhp3d.fr","Reply-To: contact@bhp3d.fr","To: "+$("gardienEmail").value.split(/[;,\s]+/).filter(validEmail).join(", "),"Cc: "+[...new Set([...$("responsableEmail").value.split(/[;,\s]+/).filter(validEmail),...(matchData.site.bailleurs?.nom==="DRANCY DEMAIN"?["jenny-marzin@ophlm-drancy.org","gardiens@ophlm-drancy.org"]:[])])].join(", "),"Bcc: cbelo@bhp3d.fr","Subject: "+encodedHeader($("mailSubject").value.trim()),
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
  // Enregistre les gardiens saisis manuellement après validation du brouillon.
  async function persistManualGuardians(){
    const client=window.feSupabase, site=matchData?.site;
    if(!client||!site?.id)throw new Error("Résidence non confirmée : enregistrement impossible.");
    const {data:{session}}=await client.auth.getSession();
    if(!session)throw new Error("Session expirée.");
    const profile=await client.from("profils").select("role,actif").eq("id",session.user.id).maybeSingle();
    if(profile.error||profile.data?.actif!==true||profile.data?.role!=="administrateur"){
      throw new Error("Seul un administrateur peut enregistrer les gardiens dans le référentiel. Le brouillon pourra tout de même être téléchargé.");
    }

    const names=matchData.guardians?.length
      ? matchData.guardians.map(fullName).filter(Boolean)
      : $("gardienNom").value.split(/[;\\n]+/).map(x=>x.trim()).filter(Boolean);
    const emails=$("gardienEmail").value.split(/[;,\\s]+/).map(x=>x.trim().toLowerCase()).filter(Boolean);
    if(!names.length)throw new Error("Aucun nom de gardien à enregistrer.");
    if(emails.some(email=>!validEmail(email)))throw new Error("Une adresse e-mail de gardien n’est pas valide.");
    if(names.length!==emails.length)throw new Error("Le nombre de noms et d’adresses e-mail ne correspond pas. Aucun gardien n’a été enregistré pour éviter une mauvaise association.");

    let created=0, completed=0, linked=0, unchanged=0;
    for(let i=0;i<names.length;i++){
      const name=names[i], email=emails[i];
      let contact=null;
      const byEmail=await client.from("contacts").select("id,nom,prenom,email,telephone,fonction").ilike("email",email).limit(2);
      if(byEmail.error)throw byEmail.error;
      if(byEmail.data?.length===1){
        contact=byEmail.data[0];
        const storedName=normRoster(fullName(contact)||contact.nom);
        if(storedName && storedName!==normRoster(name)){
          throw new Error("L’adresse "+email+" est déjà associée à un autre nom (« "+fullName(contact)+" »). Vérification manuelle nécessaire.");
        }
      }else if(byEmail.data?.length>1)throw new Error("Cette adresse e-mail correspond à plusieurs contacts : "+email);

      if(!contact){
        const byName=await client.from("contacts").select("id,nom,prenom,email,telephone,fonction").limit(1000);
        if(byName.error)throw byName.error;
        const target=normRoster(name);
        const matches=(byName.data||[]).filter(c=>normRoster(fullName(c))===target || normRoster(c.nom)===target);
        if(matches.length===1)contact=matches[0];
        else if(matches.length>1)throw new Error("Plusieurs contacts portent le nom « "+name+" ». Vérification manuelle nécessaire.");
      }

      if(contact){
        const patch={};
        if(!String(contact.email||"").trim())patch.email=email;
        if(!String(contact.fonction||"").trim())patch.fonction="Gardien";
        if(Object.keys(patch).length){
          const update=await client.from("contacts").update(patch).eq("id",contact.id);
          if(update.error)throw update.error;
          completed++;
        }else if(String(contact.email||"").trim().toLowerCase()!==email){
          // Ne jamais écraser silencieusement une adresse déjà renseignée.
          throw new Error("Le contact « "+name+" » possède déjà une autre adresse e-mail. Aucune modification automatique n’a été faite.");
        }else unchanged++;
      }else{
        const insert=await client.from("contacts").insert({nom:name,prenom:"",email,fonction:"Gardien"}).select("id").single();
        if(insert.error)throw insert.error;
        contact={id:insert.data.id};created++;
      }

      const association=await client.from("residence_contacts").upsert(
        {residence_id:site.id,contact_id:contact.id,role_contact:"gardien",principal:i===0},
        {onConflict:"residence_id,contact_id,role_contact",ignoreDuplicates:true}
      );
      if(association.error)throw association.error;
      linked++;
    }
    return {created,completed,linked,unchanged};
  }

  $("prepareBtn")?.addEventListener("click",async()=>{
    if(!analysisReady||!matchData)return status("mailStatus","Analysez d’abord les deux PDF et confirmez les destinataires.",true);
    if(!picked.FE||!picked.RA||!picked.CSV)return status("mailStatus","Les trois pièces jointes sont obligatoires : FE, RA et fichier Excel ou CSV.",true);
    const guardianEmails=$("gardienEmail").value.split(/[;,\s]+/).filter(Boolean), managerEmails=$("responsableEmail").value.split(/[;,\s]+/).filter(Boolean);
    if(!guardianEmails.length||guardianEmails.some(x=>!validEmail(x)))return status("mailStatus","Saisissez une ou plusieurs adresses e-mail valides pour les gardiens.",true);
    if(managerEmails.some(x=>!validEmail(x)))return status("mailStatus","Une adresse e-mail du référent/MP n’est pas valide. Corrigez-la ou laissez le champ vide.",true);
    $("prepareBtn").disabled=true;status("mailStatus","Création du fichier de brouillon Outlook avec les pièces jointes…");
    try{
      const blob=new Blob([await buildEml()],{type:"message/rfc822;charset=utf-8"});
      let syncMessage="";
      try{
        const saved=await persistManualGuardians();
        syncMessage=" Référentiel Supabase mis à jour : "+saved.created+" nouveau(x) gardien(s), "+saved.completed+" fiche(s) complétée(s), "+saved.linked+" association(s) vérifiée(s).";
      }catch(syncError){
        console.warn("Mémorisation du gardien non effectuée :",syncError);
        syncMessage=" Attention : le brouillon est prêt, mais le référentiel n’a pas été mis à jour : "+syncError.message;
      }
      const url=URL.createObjectURL(blob),link=document.createElement("a");
      link.href=url;link.download="Brouillon_"+matchData.site.code_residence+"_FE_RA.eml";
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      status("mailStatus","Brouillon .eml téléchargé avec les pièces jointes. Ouvrez-le dans Outlook, vérifiez puis envoyez manuellement."+syncMessage);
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
    const item={date:new Date().toLocaleString("fr-FR"),code:matchData.site.code_residence,site:matchData.site.nom||"",bailleur:matchData.site.bailleurs?.nom||"",gardien:matchData.guardians.map(fullName).join(", "),manager:matchData.managers.map(fullName).join(", ")};
    const items=readHistory();items.unshift(item);localStorage.setItem(HISTORY_KEY,JSON.stringify(items.slice(0,50)));renderHistory();
    status("mailStatus","Préparation enregistrée dans l’historique de cet appareil.");
  });

  // Import fusionné du référentiel des gardiens (prévisualisation puis validation).
  let rosterRows = [];
  const normRoster = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const cellText = value => String(value ?? "").replace(/\r/g," ").replace(/\n/g," ").replace(/\s+/g," ").trim();
  async function isAdminForRoster(){
    const client=window.feSupabase;
    const {data:{session}}=await client.auth.getSession();
    if(!session) return false;
    const {data,error}=await client.from("profils").select("role,actif").eq("id",session.user.id).maybeSingle();
    return !error && data?.actif===true && data?.role==="administrateur";
  }
  async function loadRosterBailleurs(){
    const select=$("rosterBailleur"), client=window.feSupabase;
    if(!select||!client)return;
    const {data,error}=await client.from("bailleurs").select("id,nom").eq("actif",true).order("nom");
    if(error||!data){status("rosterStatus","Impossible de charger les bailleurs.",true);return;}
    select.innerHTML='<option value="">Choisir un bailleur…</option>'+data.map(b=>'<option value="'+escapeHtml(b.id)+'">'+escapeHtml(b.nom)+'</option>').join("");
  }
  function detectRosterColumns(rows){
    let best=null;
    for(let i=0;i<Math.min(rows.length,30);i++){
      const labels=(rows[i]||[]).map(v=>normRoster(v));
      const find=tests=>labels.findIndex(v=>tests.some(t=>v===t||v.includes(t)));
      const guardian=find(["gardien","gardien(ne)","nom gardien","contact gardien","regisseur","régisseur"]);
      const residence=find(["residence","residences","nom residence","site","immeuble"]);
      const program=find(["programme","programmes","code programme"]);
      const address=find(["adresse","adresses immeubles","adresse immeuble","adresse residence"]);
      const commune=find(["commune","ville","localite"]);
      const email=find(["email","e mail","mail","courriel"]);
      const phone=find(["telephone","tel","portable","mobile"]);
      if(guardian>=0 && (residence>=0||address>=0)){
        best={headerIndex:i,guardian,residence,program,address,commune,email,phone};
        if(residence>=0&&address>=0)break;
      }
    }
    return best;
  }
  function parseGuardianCell(raw){
    const value=cellText(raw);
    if(!value)return null;
    const emails=[...value.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map(m=>m[0].toLowerCase());
    const phones=[...value.matchAll(/(?:\+33|0033|0)[1-9](?:[ .-]?\d{2}){4}/g)].map(m=>m[0].replace(/[ .-]/g,""));
    let name=value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi," ")
      .replace(/(?:\+33|0033|0)[1-9](?:[ .-]?\d{2}){4}/g," ")
      .replace(/\b(?:M|MME|MLLE|MR|MADAME|MONSIEUR)\.?\b/gi," ")
      .replace(/[–—|/]+/g," ").replace(/\s+/g," ").trim();
    return {name:name||value,email:emails.length===1?emails[0]:"",phone:phones.length===1?phones[0]:"",raw:value,multiple:emails.length>1||phones.length>1||/\b(?:M|MME)\b.*\b(?:M|MME)\b/i.test(value)};
  }
  async function analyzeRosterWorkbook(file){
    if(!window.XLSX)throw new Error("Le lecteur Excel n’a pas pu être chargé. Actualisez la page.");
    const buffer=await file.arrayBuffer();
    const book=XLSX.read(buffer,{type:"array",cellText:true,cellDates:false});
    const collected=new Map(), skipped=[];
    for(const sheetName of book.SheetNames){
      const sheet=book.Sheets[sheetName];
      const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:""});
      const cols=detectRosterColumns(rows);
      if(!cols){skipped.push(sheetName+" (colonnes gardien/résidence non reconnues)");continue;}
      let currentGuardian=null,currentResidence="",currentProgram="",currentAddress="",currentCommune="";
      for(let i=cols.headerIndex+1;i<rows.length;i++){
        const row=rows[i]||[];
        const val=index=>index>=0?cellText(row[index]):"";
        const guardianCell=val(cols.guardian);
        if(guardianCell)currentGuardian=parseGuardianCell(guardianCell);
        if(val(cols.residence)){
          currentResidence=val(cols.residence);
          currentAddress="";
          currentCommune="";
        }
        if(val(cols.program))currentProgram=val(cols.program);
        if(val(cols.address))currentAddress=val(cols.address);
        if(val(cols.commune))currentCommune=val(cols.commune);
        const guardian=currentGuardian;
        if(!guardian||!currentResidence)continue;
        if(!guardian.name || guardian.name.length<2)continue;
        const key=[normRoster(currentResidence),normRoster(currentCommune),normRoster(guardian.name)].join("|");
        const item={sheet:sheetName,guardian,residenceName:currentResidence,program:currentProgram,address:currentAddress,commune:currentCommune,
          email:val(cols.email)||guardian.email,phone:val(cols.phone)||guardian.phone,review:guardian.multiple};
        if(!collected.has(key))collected.set(key,item);
        else{
          const old=collected.get(key);
          if(!old.email&&item.email)old.email=item.email;
          if(!old.phone&&item.phone)old.phone=item.phone;
          if(old.review||item.review)old.review=true;
        }
      }
    }
    return {items:[...collected.values()],skipped};
  }
  function renderRosterPreview(){
    const box=$("rosterPreview");
    const counts={matched:rosterRows.filter(x=>x.residenceId).length,unmatched:rosterRows.filter(x=>!x.residenceId).length,review:rosterRows.filter(x=>x.review).length};
    box.hidden=false;
    const body=rosterRows.map((x,i)=>'<tr><td>'+escapeHtml(x.guardian.name)+'</td><td>'+escapeHtml(x.email||"E-mail absent")+'</td><td>'+escapeHtml(x.phone||"—")+'</td><td>'+escapeHtml(x.residenceName)+(x.program?' · programme '+escapeHtml(x.program):'')+'</td><td>'+escapeHtml(x.commune||"")+'</td><td class="roster-status '+(x.residenceId?(x.review?"warn":"ok"):"bad")+'">'+(x.residenceId?(x.review?"À vérifier":"Correspondance exacte"):"Résidence non reconnue")+'</td></tr>').join("");
    box.innerHTML='<div class="roster-summary"><span class="roster-pill">'+rosterRows.length+' contact(s) détecté(s)</span><span class="roster-pill">'+counts.matched+' résidence(s) reconnue(s)</span><span class="roster-pill">'+counts.unmatched+' sans correspondance</span><span class="roster-pill">'+counts.review+' à vérifier</span></div><p class="helper">Seules les lignes associées à une résidence existante et non signalées « à vérifier » seront importées. Les autres seront ignorées pour éviter une mauvaise association.</p><div style="overflow-x:auto"><table class="roster-table"><thead><tr><th>Gardien</th><th>E-mail</th><th>Téléphone</th><th>Résidence / programme</th><th>Commune</th><th>Correspondance</th></tr></thead><tbody>'+body+'</tbody></table></div><div class="roster-actions"><button class="btn btn-primary" id="confirmRosterBtn" type="button">Valider la fusion dans Supabase</button><button class="btn btn-secondary" id="cancelRosterBtn" type="button">Annuler l’aperçu</button></div>';
    $("confirmRosterBtn").disabled=counts.matched===0;
    $("confirmRosterBtn").addEventListener("click",saveRoster);
    $("cancelRosterBtn").addEventListener("click",()=>{rosterRows=[];box.hidden=true;status("rosterStatus","Aperçu annulé.");});
  }
  async function saveRoster(){
    const btn=$("confirmRosterBtn");
    if(!(await isAdminForRoster()))return status("rosterStatus","Accès refusé : seuls les administrateurs peuvent importer des gardiens.",true);
    btn.disabled=true;
    const client=window.feSupabase, selected=rosterRows.filter(x=>x.residenceId&&!x.review);
    let added=0,updated=0,linked=0,errors=0;
    for(const item of selected){
      try{
        let contact=null;
        if(item.email){
          const q=await client.from("contacts").select("id,nom,prenom,email,telephone,fonction").ilike("email",item.email).limit(2);
          if(q.error)throw q.error;
          if(q.data?.length===1)contact=q.data[0];
          else if(q.data?.length>1)throw new Error("Adresse e-mail en doublon");
        }
        if(!contact&&item.phone){
          const q=await client.from("contacts").select("id,nom,prenom,email,telephone,fonction").eq("telephone",item.phone).limit(2);
          if(q.error)throw q.error;
          if(q.data?.length===1)contact=q.data[0];
          else if(q.data?.length>1)throw new Error("Téléphone en doublon");
        }
        if(!contact){
          const q=await client.from("contacts").select("id,nom,prenom,email,telephone,fonction").limit(1000);
          if(q.error)throw q.error;
          const same=(q.data||[]).filter(c=>normRoster([c.prenom,c.nom].filter(Boolean).join(" "))===normRoster(item.guardian.name) && (!item.phone||!c.telephone||c.telephone===item.phone));
          if(same.length===1)contact=same[0];
          else if(same.length>1)throw new Error("Plusieurs contacts portent ce nom");
        }
        const contactPayload={nom:item.guardian.name.trim(),prenom:"",email:item.email||null,telephone:item.phone||null,fonction:"gardien"};
        if(contact){
          const patch={};
          if(contactPayload.email&&contact.email!==contactPayload.email)patch.email=contactPayload.email;
          if(contactPayload.telephone&&contact.telephone!==contactPayload.telephone)patch.telephone=contactPayload.telephone;
          if(!contact.fonction)patch.fonction="gardien";
          if(Object.keys(patch).length){
            const u=await client.from("contacts").update(patch).eq("id",contact.id);
            if(u.error)throw u.error;updated++;
          }
        }else{
          const ins=await client.from("contacts").insert(contactPayload).select("id").single();
          if(ins.error)throw ins.error;contact={id:ins.data.id};added++;
        }
        const link=await client.from("residence_contacts").upsert({residence_id:item.residenceId,contact_id:contact.id,role_contact:"gardien",principal:true},{onConflict:"residence_id,contact_id,role_contact",ignoreDuplicates:true});
        if(link.error)throw link.error;linked++;
      }catch(err){errors++;console.error("Import gardien",item.guardian.name,err);}
    }
    status("rosterStatus","Fusion terminée : "+added+" nouveau(x) contact(s), "+updated+" contact(s) actualisé(s), "+linked+" association(s) traitée(s), "+errors+" erreur(s). Les anciens gardiens ont été conservés.",errors>0);
    btn.disabled=false;
  }
  $("analyzeRosterBtn")?.addEventListener("click",async()=>{
    if(!(await isAdminForRoster()))return status("rosterStatus","Accès refusé : cette fonction est réservée aux administrateurs.",true);
    const bailleurId=$("rosterBailleur").value,file=$("rosterFile").files?.[0];
    if(!bailleurId)return status("rosterStatus","Choisissez d’abord le bailleur concerné.",true);
    if(!file)return status("rosterStatus","Sélectionnez un fichier Excel (.xlsx ou .xls).",true);
    $("analyzeRosterBtn").disabled=true;
    try{
      status("rosterStatus","Lecture des onglets et détection des colonnes…");
      const parsed=await analyzeRosterWorkbook(file);
      if(!parsed.items.length)throw new Error("Aucun gardien associé à une résidence n’a été détecté dans ce fichier.");
      const {data:sites,error}=await window.feSupabase.from("residences").select("id,code_residence,nom,adresse,commune").eq("bailleur_id",bailleurId).eq("actif",true);
      if(error)throw error;
      rosterRows=parsed.items.map(item=>{
        const name=normRoster(item.residenceName),commune=normRoster(item.commune),address=normRoster(item.address);
        let matches=(sites||[]).filter(s=>normRoster(s.nom)===name);
        if(!matches.length&&address)matches=(sites||[]).filter(s=>normRoster(s.adresse)===address);
        if(matches.length>1&&commune)matches=matches.filter(s=>normRoster(s.commune)===commune);
        return {...item,residenceId:matches.length===1?matches[0].id:null,siteLabel:matches.length===1?matches[0].nom:"",review:item.review||matches.length>1};
      });
      renderRosterPreview();
      status("rosterStatus",parsed.items.length+" ligne(s) analysée(s). "+(parsed.skipped.length?parsed.skipped.length+" onglet(s) ignoré(s) faute de colonnes reconnues.":"Tous les onglets contenant les colonnes attendues ont été analysés.") );
    }catch(err){status("rosterStatus","Analyse impossible : "+err.message,true);}
    finally{$("analyzeRosterBtn").disabled=false;}
  });
  // Recharge les listes après restauration/ouverture de la session Supabase.
  window.addEventListener("fe-auth-ready",()=>{loadBailleurs();loadRosterBailleurs();});
  loadRosterBailleurs();
  renderFiles();renderHistory();loadBailleurs();
})();