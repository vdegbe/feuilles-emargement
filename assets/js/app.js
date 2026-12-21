(() => {
  const $ = (id) => document.getElementById(id);
  const fields = ["bailleur","codeResidence","nomResidence","gardienNom","gardienEmail","responsableNom","responsableEmail","mailSubject","mailBody"];
  const files = {FE:null,RA:null,CSV:null};
  async function loadBailleurs() {
    const select = $("bailleur");
    const status = $("bailleurStatus");
    const client = window.feSupabase;
    const fallback = ["1001 Vies Habitat","Emmaüs Habitat","HÉNÉO","IRP","RLF","RIVP","TMH","SEQENS","Valophis"];
    if (!client) {
      select.innerHTML = '<option value="">Base indisponible</option>';
      if (status) status.textContent = "Connexion à Supabase indisponible.";
      return;
    }
    const { data, error } = await client.from("bailleurs").select("id,nom").eq("actif", true).order("nom");
    select.innerHTML = '<option value="">Sélectionner un bailleur</option>';
    if (error) {
      select.innerHTML += fallback.map(n => '<option value="'+escapeHtml(n)+'">'+escapeHtml(n)+'</option>').join("");
      if (status) status.textContent = "Impossible de lire la liste Supabase. Liste indicative affichée ; vérifiez la connexion.";
      return;
    }
    if (!data || data.length === 0) {
      select.innerHTML += fallback.map(n => '<option value="'+escapeHtml(n)+'">'+escapeHtml(n)+'</option>').join("");
      if (status) status.textContent = "Aucun bailleur enregistré. Exécutez le script d'initialisation fourni dans le dépôt GitHub.";
      return;
    }
    select.innerHTML += data.map(b => '<option value="'+escapeHtml(b.id)+'" data-name="'+escapeHtml(b.nom)+'">'+escapeHtml(b.nom)+'</option>').join("");
    if (status) status.textContent = data.length + " bailleur(s) chargé(s) depuis Supabase.";
  }

  const historyKey = "feuilles-emargement-history-v1";
  const history = () => { try { return JSON.parse(localStorage.getItem(historyKey) || "[]"); } catch { return []; } };
  const setStatus = (id, message, error=false) => { const el=$(id); el.textContent=message; el.classList.toggle("error",error); };
  ["FE","RA","CSV"].forEach(kind => {
    $("file"+kind).addEventListener("change", e => {
      files[kind] = e.target.files[0] || null;
      $("name"+kind).textContent = files[kind] ? files[kind].name : "Aucun fichier sélectionné";
      $("statFiles").textContent = Object.values(files).filter(Boolean).length + "/3";
      updateAttachments();
    });
  });
  function updateAttachments() {
    $("attachmentList").innerHTML = ["FE","RA","CSV"].map(k => "<li>"+k+" : "+(files[k] ? escapeHtml(files[k].name) : "non sélectionné")+"</li>").join("");
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  $("analyzeBtn").addEventListener("click", async () => {
    if (!files.FE || !files.RA || !files.CSV) return setStatus("fileStatus","Sélectionnez les 3 documents avant l’analyse.",true);
    if (!files.FE.name.toLowerCase().endsWith(".pdf") || !files.RA.name.toLowerCase().endsWith(".pdf") || !files.CSV.name.toLowerCase().endsWith(".csv")) return setStatus("fileStatus","Formats attendus : FE PDF, RA PDF et CSV.",true);
    let csvText = "";
    try { csvText = await files.CSV.text(); } catch {}
    const combined = [files.FE.name,files.RA.name,files.CSV.name,csvText.slice(0,12000)].join(" ");
    const match = combined.match(/\b(\d{3,8}_[A-ZÀ-Ü0-9-]+)\b/i);
    if (match && !$("codeResidence").value) $("codeResidence").value = match[1];
    const bailleurs = ["SEQENS","IRP","RLF","RIVP","HENEO","HÉNÉO","EMMAUS","EMMAÜS","VALOPHIS","1001 VIES"];
    const detected = bailleurs.find(b => combined.toUpperCase().includes(b));
    if (detected && !$("bailleur").value) {
      const option = [...$("bailleur").options].find(o => o.text.toUpperCase().includes(detected.replace("HENEO","HÉNÉO").replace("EMMAUS","EMMAÜS")) || o.text.toUpperCase().includes(detected));
      if (option) $("bailleur").value = option.value;
    }
    setStatus("fileStatus","3 fichiers présents. Détection indicative terminée : vérifiez le code et le bailleur avant de continuer.");
  });
  function validate() {
    if (!$("gardienEmail").value.trim() || !$("responsableEmail").value.trim()) return "Renseignez l’adresse e-mail du gardien et du supérieur hiérarchique.";
    if (!$("gardienEmail").checkValidity() || !$("responsableEmail").checkValidity()) return "Vérifiez le format des deux adresses e-mail.";
    if (!files.FE || !files.RA || !files.CSV) return "Ajoutez les trois pièces jointes FE, RA et CSV.";
    return "";
  }
  function recipients() { return [$("gardienEmail").value.trim(),$("responsableEmail").value.trim()].filter(Boolean).join(","); }
  $("prepareBtn").addEventListener("click", () => {
    const err=validate(); if(err) return setStatus("mailStatus",err,true);
    const url="mailto:"+recipients()+"?subject="+encodeURIComponent($("mailSubject").value)+"&body="+encodeURIComponent($("mailBody").value);
    setStatus("mailStatus","Votre messagerie va s’ouvrir. Pensez à joindre les trois fichiers manuellement et à vérifier le message avant l’envoi.");
    window.location.href=url;
  });
  $("saveBtn").addEventListener("click", () => {
    const err=validate(); if(err) return setStatus("mailStatus",err,true);
    const item={date:new Date().toLocaleString("fr-FR"),bailleur:$("bailleur").value,code:$("codeResidence").value,nom:$("nomResidence").value,files:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,v?.name||""]))};
    const all=history(); all.unshift(item); localStorage.setItem(historyKey,JSON.stringify(all.slice(0,50))); renderHistory();
    setStatus("mailStatus","Dossier ajouté à l’historique local de ce navigateur.");
  });
  function renderHistory() {
    const items=history(); $("statHistory").textContent=items.length;
    $("historyList").innerHTML=items.length ? items.map(x=>'<article class="history-item"><div><strong>'+escapeHtml(x.code||"Code non renseigné")+' — '+escapeHtml(x.nom||"Résidence non renseignée")+'</strong><small>'+escapeHtml(x.bailleur||"Bailleur à préciser")+' · '+escapeHtml(x.date)+'</small><small>'+Object.entries(x.files).map(([k,v])=>k+": "+(v?escapeHtml(v):"manquant")).join(" · ")+'</small></div></article>').join("") : '<p class="empty-state">Aucun dossier enregistré.</p>';
  }
  document.querySelectorAll(".steps a").forEach(a=>a.addEventListener("click",()=>{}));
  renderHistory(); updateAttachments();
  loadBailleurs();
})();