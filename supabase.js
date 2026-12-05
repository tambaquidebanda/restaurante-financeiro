const SB_URL         = 'https://pwmpqdaaogrrdlqxcqev.supabase.co';
const SB_KEY         = 'sb_publishable_cXM-E40ByxSXH0daCneFOw_FP2nOjMn';
// A chave de servico (service_role) NAO fica mais aqui: este arquivo e publico no
// GitHub Pages. A gestao de usuarios passa pela Edge Function 'admin-usuarios'.

let supabaseClient = null;

function inicializarSupabase(url, key) {
  supabaseClient = window.supabase.createClient(url, key, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false
    }
  });
  return supabaseClient;
}

function obterSupabase() {
  if (supabaseClient) return supabaseClient;
  return inicializarSupabase(SB_URL, SB_KEY);
}

async function fazerLogin(email, senha) {
  return await obterSupabase().auth.signInWithPassword({ email, password: senha });
}

async function fazerLogout() {
  return await obterSupabase().auth.signOut();
}

async function obterSessao() {
  const db = obterSupabase();
  if (!db) return null;
  const { data: { session } } = await db.auth.getSession();
  return session;
}

async function obterUsuarioAtual() {
  const db = obterSupabase();
  if (!db) return null;
  const { data: { user } } = await db.auth.getUser();
  return user;
}

async function alterarMinhaSenha(novaSenha) {
  return await obterSupabase().auth.updateUser({ password: novaSenha });
}
