(() => {
  const SUPABASE_URL = "https://nyorxtfkvdrtbuqcjirl.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_SUwiOloQrjCQh33L_2euJg_sp_E6XH-";
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  window.feSupabase = client;
  const loginScreen = document.getElementById("loginScreen");
  const appShell = document.getElementById("appShell");
  const form = document.getElementById("loginForm");
  const status = document.getElementById("loginStatus");
  const showLogin = (message = "") => {
    appShell.hidden = true;
    loginScreen.hidden = false;
    status.textContent = message;
  };
  const showApp = (email) => {
    loginScreen.hidden = true;
    appShell.hidden = false;
    document.getElementById("currentUserLabel").textContent = email || "Utilisateur connecté";
    window.dispatchEvent(new Event("fe-auth-ready"));
  };
  async function checkSession(session) {
    if (!session) return showLogin();
    const { data, error } = await client.from("profils").select("role,actif").eq("id", session.user.id).maybeSingle();
    if (error || !data || !data.actif) {
      await client.auth.signOut();
      return showLogin("Profil introuvable ou désactivé. Contactez l'administrateur.");
    }
    showApp(session.user.email);
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    status.textContent = "Connexion en cours…";
    const { data, error } = await client.auth.signInWithPassword({
      email: document.getElementById("loginEmail").value.trim(),
      password: document.getElementById("loginPassword").value
    });
    if (error) return showLogin("Connexion impossible : vérifiez votre adresse e-mail et votre mot de passe.");
    await checkSession(data.session);
  });
  document.getElementById("logoutBtn").addEventListener("click", async () => {
    await client.auth.signOut();
    showLogin("Vous êtes déconnecté.");
  });
  client.auth.getSession().then(({data}) => checkSession(data.session));
  client.auth.onAuthStateChange((_event, session) => {
    if (!session) showLogin();
  });
})();