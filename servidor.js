/* Cabo Brisa — API
   Pedidos, estoque, contas, chat, ranking mensal e painel do admin.
   Senha com scrypt, sessão por token aleatório em cookie httpOnly.
   O site fica em cabostore.de; aqui só a API. */
const express = require("express");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 10000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || process.env.ADMIN || "";
const RELIGAR_SENHA = process.env.RELIGAR_SENHA || "";
const SITE_ORIGIN = process.env.SITE_ORIGIN || "https://cabostore.de";
const TG_TOKEN = process.env.TELEGRAM_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT || process.env.TELEGRAM_CHAT_ID || "";
const PROD = process.env.NODE_ENV !== "dev";

let modoManutencao = false;
let bancoPronto = false;

const PERMITIDAS = [
  SITE_ORIGIN,
  "https://cabostore.de",
  "https://www.cabostore.de",
  "https://api.cabostore.de",
  "http://localhost:3000",
  "http://localhost:5173"
];

app.set("trust proxy", 1);
app.use(express.json({ limit: "64kb" }));
app.use((req, res, next) => {
  if (["/servidor.js", "/package.json", "/package-lock.json"].includes(req.path)) {
    return res.status(404).send("Not found");
  }
  next();
});
app.use(express.static(__dirname));

/* ---------- CORS ---------- */
app.use(function (req, res, next) {
  const origem = req.headers.origin;
  if (origem && PERMITIDAS.indexOf(origem) !== -1) {
    res.setHeader("Access-Control-Allow-Origin", origem);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-token");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

/* ---------- banco ---------- */
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.indexOf("localhost") === -1
    ? { rejectUnauthorized: false } : false,
  max: 5,
  idleTimeoutMillis: 30000
});

pool.on("error", function (e) { console.error("pool", e.message); });

/* ---------- manutenção (persistida em config_sistema) ---------- */
app.use(async function (req, res, next) {
  if (bancoPronto) {
    try {
      const cfg = await pool.query(
        "SELECT valor FROM config_sistema WHERE chave = 'modo_manutencao'"
      );
      if (cfg.rows[0]) modoManutencao = cfg.rows[0].valor === "1";
    } catch (_) { /* mantém estado em memória */ }
  }

  if (!modoManutencao) return next();
  if (req.path.startsWith("/api/admin") || req.path === "/") return next();
  return res.status(503).json({ erro: "Site em manutenção.", noAr: true });
});

/* ---------- cookies ---------- */
function lerCookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach(function (p) {
    const i = p.indexOf("=");
    if (i > 0) {
      out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
    }
  });
  return out;
}
function setCookie(res, nome, valor, maxAgeSeg) {
  res.append("Set-Cookie", nome + "=" + encodeURIComponent(valor) +
    "; Path=/; HttpOnly; SameSite=None" + (PROD ? "; Secure" : "") +
    "; Max-Age=" + maxAgeSeg);
}
function limpaCookie(res, nome) {
  res.append("Set-Cookie", nome + "=; Path=/; HttpOnly; SameSite=None" +
    (PROD ? "; Secure" : "") + "; Max-Age=0");
}

function mesAtualSP(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  return `${y}-${m}`;
}

async function criaTabelas() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS config_sistema (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );
  `);
  await pool.query(`
    INSERT INTO config_sistema (chave, valor)
    VALUES ('modo_manutencao', '0')
    ON CONFLICT (chave) DO NOTHING;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      senha TEXT NOT NULL,
      total_gasto NUMERIC(10,2) NOT NULL DEFAULT 0,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS total_gasto NUMERIC(10,2) NOT NULL DEFAULT 0");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pedidos (
      id SERIAL PRIMARY KEY,
      codigo TEXT,
      segredo TEXT,
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      nome TEXT NOT NULL,
      telefone TEXT,
      endereco TEXT,
      cep TEXT,
      bairro TEXT,
      fora_regiao BOOLEAN NOT NULL DEFAULT FALSE,
      itens TEXT NOT NULL,
      subtotal NUMERIC(10,2) NOT NULL DEFAULT 0,
      desconto NUMERIC(10,2) NOT NULL DEFAULT 0,
      cupom_usado TEXT,
      frete NUMERIC(10,2) NOT NULL DEFAULT 0,
      total NUMERIC(10,2) NOT NULL DEFAULT 0,
      obs TEXT,
      status TEXT NOT NULL DEFAULT 'aguardando pix',
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS codigo TEXT");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS segredo TEXT");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cep TEXT");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS bairro TEXT");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS fora_regiao BOOLEAN NOT NULL DEFAULT FALSE");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS subtotal NUMERIC(10,2) NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS desconto NUMERIC(10,2) NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS cupom_usado TEXT");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS frete NUMERIC(10,2) NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'aguardando pix'");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS pedidos_codigo ON pedidos (codigo)");
  await pool.query("CREATE INDEX IF NOT EXISTS pedidos_usuario_status_data ON pedidos (usuario_id, status, criado_em)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sessoes (
      token TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expira_em TIMESTAMPTZ NOT NULL
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS estoque_produtos (
      produto TEXT PRIMARY KEY,
      unidades INTEGER NOT NULL DEFAULT 0
    );
  `);
  try {
    await pool.query(`
      INSERT INTO estoque_produtos (produto, unidades) VALUES
        ('prensado', 0), ('mdma', 0), ('kit', 0)
      ON CONFLICT (produto) DO NOTHING;
    `);
  } catch (e) { console.warn("seed de estoque:", e.message); }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS mensagens (
      id SERIAL PRIMARY KEY,
      chave TEXT NOT NULL,
      de TEXT NOT NULL,
      nome TEXT,
      texto TEXT NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query("ALTER TABLE mensagens ADD COLUMN IF NOT EXISTS chave TEXT");
  await pool.query("ALTER TABLE mensagens ADD COLUMN IF NOT EXISTS de TEXT");
  await pool.query("ALTER TABLE mensagens ADD COLUMN IF NOT EXISTS nome TEXT");
  await pool.query("ALTER TABLE mensagens ADD COLUMN IF NOT EXISTS texto TEXT");
  await pool.query("ALTER TABLE mensagens ADD COLUMN IF NOT EXISTS criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()");
  await pool.query("CREATE INDEX IF NOT EXISTS mensagens_chave_id ON mensagens (chave, id)");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS avaliacoes (
      id SERIAL PRIMARY KEY,
      pedido TEXT,
      nome TEXT,
      nota INTEGER NOT NULL,
      comentario TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS cupons (
      codigo TEXT PRIMARY KEY,
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
      motivo TEXT,
      valor NUMERIC(10,2) NOT NULL DEFAULT 2,
      usado BOOLEAN NOT NULL DEFAULT FALSE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query("ALTER TABLE cupons ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL");
  await pool.query("ALTER TABLE cupons ADD COLUMN IF NOT EXISTS motivo TEXT");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ranking_fechos (
      mes TEXT PRIMARY KEY,
      top3 JSONB NOT NULL,
      fechado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS diario (
      id SERIAL PRIMARY KEY,
      texto TEXT NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS lotes (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      origem TEXT,
      aparencia TEXT,
      cheiro TEXT,
      preco_g NUMERIC(10,2) NOT NULL DEFAULT 0,
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await migraEstoqueAntigo();

  const cfg = await pool.query(
    "SELECT valor FROM config_sistema WHERE chave = 'modo_manutencao'"
  );
  modoManutencao = cfg.rows[0] && cfg.rows[0].valor === "1";
  bancoPronto = true;
}

async function migraEstoqueAntigo() {
  try {
    const cols = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'estoque'`);
    const nomes = cols.rows.map(function (r) { return r.column_name; });
    if (!nomes.length) return;

    if (nomes.indexOf("produto") !== -1) {
      await pool.query(`
        INSERT INTO estoque_produtos (produto, unidades)
        SELECT produto, COALESCE(unidades, 0) FROM estoque
        WHERE produto IS NOT NULL
        ON CONFLICT (produto) DO NOTHING`);
      return;
    }
    const mapa = { prensado: "prensado", mdma: "mdma", cocaina: "mdma", kit: "kit" };
    const achadas = Object.keys(mapa).filter(function (c) { return nomes.indexOf(c) !== -1; });
    if (!achadas.length) return;
    const r = await pool.query("SELECT " + achadas.join(", ") + " FROM estoque LIMIT 1");
    if (!r.rows.length) return;
    for (const c of achadas) {
      await pool.query(
        `INSERT INTO estoque_produtos (produto, unidades) VALUES ($1, $2)
         ON CONFLICT (produto) DO UPDATE
         SET unidades = GREATEST(estoque_produtos.unidades, EXCLUDED.unidades)`,
        [mapa[c], parseInt(r.rows[0][c], 10) || 0]);
    }
  } catch (e) { console.warn("migração de estoque ignorada:", e.message); }
}

/* ---------- senha ---------- */
function hashSenha(senha) {
  const sal = crypto.randomBytes(16).toString("hex");
  const h = crypto.scryptSync(String(senha), sal, 32).toString("hex");
  return sal + ":" + h;
}
function confereSenha(senha, guardado) {
  const partes = String(guardado || "").split(":");
  if (partes.length !== 2) return false;
  const alvo = Buffer.from(partes[1], "hex");
  const teste = crypto.scryptSync(String(senha), partes[0], 32);
  if (alvo.length !== teste.length) return false;
  return crypto.timingSafeEqual(alvo, teste);
}
function senhaIgual(recebida, esperada) {
  if (!recebida || !esperada) return false;
  const a = Buffer.from(String(recebida));
  const b = Buffer.from(String(esperada));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
function semAcentoEmail(v) {
  return String(v || "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/* ---------- sessão ---------- */
async function usuarioDaSessao(req) {
  const token = lerCookies(req).cb_sessao;
  if (!token) return null;
  const s = await pool.query(
    "SELECT usuario_id FROM sessoes WHERE token = $1 AND expira_em > NOW()", [token]);
  if (!s.rows.length) return null;
  const u = await pool.query(
    "SELECT id, nome, email FROM usuarios WHERE id = $1", [s.rows[0].usuario_id]);
  return u.rows[0] || null;
}
async function abreSessao(res, usuarioId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expira = new Date(Date.now() + 30 * 86400000);
  await pool.query(
    "INSERT INTO sessoes (token, usuario_id, expira_em) VALUES ($1, $2, $3)",
    [token, usuarioId, expira]);
  setCookie(res, "cb_sessao", token, 30 * 86400);
}

/* ---------- limites simples ---------- */
const tentativas = new Map();
function limitar(chave, max, janelaMs) {
  const agora = Date.now();
  const r = tentativas.get(chave) || { n: 0, t: agora };
  if (agora - r.t > janelaMs) { r.n = 0; r.t = agora; }
  r.n++;
  tentativas.set(chave, r);
  return r.n <= max;
}

/* ---------- telegram ---------- */
async function avisaTelegram(texto) {
  if (!TG_TOKEN || !TG_CHAT) return;
  try {
    await fetch("https://api.telegram.org/bot" + TG_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TG_CHAT,
        text: texto,
        parse_mode: "HTML",
        disable_web_page_preview: true
      })
    });
  } catch (e) { /* aviso não pode derrubar o pedido */ }
}

/* ---------- admin ---------- */
function ehAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const t = req.headers["x-admin-token"] || req.query.token || req.query.admin || "";
  return senhaIgual(t, ADMIN_TOKEN);
}
function exigeAdmin(req, res, next) {
  const enviado = req.headers["x-admin-token"] || req.query.token || req.query.admin || "";
  if (!ADMIN_TOKEN) {
    return res.status(401).json({ erro: "Token do admin não configurado no servidor." });
  }
  if (!enviado) return res.status(401).json({ erro: "Token ausente." });
  if (!ehAdmin(req)) return res.status(403).json({ erro: "Token inválido." });
  next();
}

function nomeCurto(nome) {
  const partes = String(nome || "Cliente").trim().split(/\s+/);
  return partes[0] + (partes[1] ? " " + partes[1][0] + "." : "");
}

const PREMIOS_TOP3 = [
  { posicao: 1, recompensa: "Caneca personalizada do Cabo Brisa", cupom_valor: 0 },
  { posicao: 2, recompensa: "Cupom de R$ 20 de desconto", cupom_valor: 20 },
  { posicao: 3, recompensa: "Cupom de R$ 10 de desconto", cupom_valor: 10 }
];

async function calcularTop3Mes(mes) {
  const r = await pool.query(
    `SELECT u.id AS usuario_id,
            u.nome,
            COALESCE(SUM(p.total), 0)::numeric(10,2) AS total_mes,
            COUNT(p.id)::int AS pedidos_mes
     FROM pedidos p
     JOIN usuarios u ON u.id = p.usuario_id
     WHERE p.usuario_id IS NOT NULL
       AND p.status IN ('pix confirmado', 'motoboy chamado', 'a caminho', 'entregue')
       AND to_char((p.criado_em AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') = $1
     GROUP BY u.id, u.nome
     HAVING COALESCE(SUM(p.total), 0) > 0
     ORDER BY total_mes DESC, pedidos_mes DESC, u.id ASC
     LIMIT 3`,
    [mes]
  );

  return r.rows.map(function (row, idx) {
    const premio = PREMIOS_TOP3[idx];
    return {
      posicao: idx + 1,
      usuario_id: row.usuario_id,
      nome: nomeCurto(row.nome),
      total: Number(row.total_mes),
      pedidos: row.pedidos_mes,
      recompensa: premio.recompensa
    };
  });
}

/* ---------- estado público ---------- */
app.get("/api/estado", async function (req, res) {
  try {
    const est = await pool.query("SELECT produto, unidades FROM estoque_produtos");
    const estoque = { maconha: 0, cocaina: 0, kit: 0 };
    est.rows.forEach(function (l) {
      if (l.produto === "prensado") estoque.maconha = l.unidades;
      if (l.produto === "mdma") estoque.cocaina = l.unidades;
      if (l.produto === "kit") estoque.kit = l.unidades;
    });
    const usuario = await usuarioDaSessao(req);
    res.json({ noAr: modoManutencao, estoque: estoque, usuario: usuario });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao ler estado." });
  }
});

/* ---------- contas ---------- */
async function tratarLogin(req, res) {
  const email = semAcentoEmail(req.body.email);
  const senha = String(req.body.senha || "");
  if (!email || !senha) return res.status(400).json({ erro: "Preenche e-mail e senha." });
  if (!limitar("ent" + email, 8, 900000)) {
    return res.status(429).json({ erro: "Muitas tentativas. Espera 15 minutos." });
  }
  try {
    const r = await pool.query(
      "SELECT id, nome, email, senha FROM usuarios WHERE email = $1", [email]);
    const u = r.rows[0];
    if (!u || !confereSenha(senha, u.senha)) {
      return res.status(401).json({ erro: "E-mail e senha não conferem." });
    }
    await abreSessao(res, u.id);
    res.json({ usuario: { id: u.id, nome: u.nome, email: u.email } });
  } catch (err) {
    console.error("login", err);
    res.status(500).json({ erro: "Não deu pra entrar agora." });
  }
}

app.post("/api/cadastro", async function (req, res) {
  const nome = String(req.body.nome || "").trim().slice(0, 40);
  const email = semAcentoEmail(req.body.email);
  const senha = String(req.body.senha || "");
  if (nome.length < 2) return res.status(400).json({ erro: "Escreve seu nome." });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ erro: "E-mail inválido." });
  }
  if (senha.length < 4) return res.status(400).json({ erro: "Senha muito curta." });
  if (!limitar("cad" + email, 6, 600000)) {
    return res.status(429).json({ erro: "Muitas tentativas. Espera um pouco." });
  }
  try {
    const r = await pool.query(
      "INSERT INTO usuarios (nome, email, senha) VALUES ($1, $2, $3) RETURNING id, nome, email",
      [nome, email, hashSenha(senha)]);
    await abreSessao(res, r.rows[0].id);
    res.status(201).json({ usuario: r.rows[0] });
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ erro: "Esse e-mail já tem conta." });
    console.error("cadastro", err);
    res.status(500).json({ erro: "Não deu pra criar a conta agora." });
  }
});

app.post("/api/login", tratarLogin);
app.post("/api/entrar", tratarLogin);

app.get("/api/me", async function (req, res) {
  try {
    const u = await usuarioDaSessao(req);
    if (!u) return res.status(401).json({ erro: "Sem sessão." });
    res.json({ usuario: u });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao conferir a sessão." });
  }
});

app.post("/api/sair", async function (req, res) {
  const token = lerCookies(req).cb_sessao;
  try {
    if (token) await pool.query("DELETE FROM sessoes WHERE token = $1", [token]);
  } catch (e) { /* sair sempre dá certo pro cliente */ }
  limpaCookie(res, "cb_sessao");
  res.json({ ok: true });
});

/* ---------- pedidos ---------- */
const STATUS_VALIDOS = [
  "aguardando pix", "pix confirmado", "motoboy chamado",
  "a caminho", "entregue", "cancelado"
];
const STATUS_CONTAM_RANKING = [
  "pix confirmado", "motoboy chamado", "a caminho", "entregue"
];

function moedaNum(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 100) / 100;
}

async function criarPedido(req, res) {
  const b = req.body || {};
  const usuario = await usuarioDaSessao(req);
  const nome = usuario ? usuario.nome : (String(b.nome || "Cliente").trim().slice(0, 60) || "Cliente");
  const telefone = String(b.telefone || b.zap || "").trim().slice(0, 24);
  const cep = String(b.cep || "").replace(/\D/g, "").slice(0, 8);
  const bairro = String(b.bairro || "").trim().slice(0, 80);
  const foraRegiao = Boolean(b.fora_regiao);
  const obs = String(b.obs || "").trim().slice(0, 240);
  const cupomCod = String(b.cupom || "").trim().toUpperCase();

  let enderecoJson = "";
  if (typeof b.endereco === "string") {
    enderecoJson = JSON.stringify({
      endereco: b.endereco.trim().slice(0, 200),
      cep: cep ? cep.slice(0, 5) + "-" + cep.slice(5) : "",
      bairro: bairro
    });
  } else if (b.endereco && typeof b.endereco === "object") {
    enderecoJson = JSON.stringify({
      endereco: String(b.endereco.endereco || "").trim().slice(0, 200),
      cep: String(b.endereco.cep || cep).slice(0, 10),
      bairro: String(b.endereco.bairro || bairro).slice(0, 80)
    });
  }

  let linhas = [];
  let subtotal = 0;

  if (Array.isArray(b.itens) && b.itens.length) {
    const todosString = b.itens.every(function (x) { return typeof x === "string"; });
    if (todosString) {
      linhas = b.itens.map(function (s) { return String(s).trim().slice(0, 120); }).filter(Boolean);
    } else {
      const PRECOS = { prensado: 25, mdma: 50, kit: 80 };
      for (const it of b.itens) {
        const nomeItem = String(it.nome || "").toLowerCase();
        const qtd = Math.max(0, Math.min(99, parseInt(it.qtd, 10) || 0));
        const preco = PRECOS[nomeItem];
        if (!preco || !qtd) continue;
        subtotal += preco * qtd;
        linhas.push(qtd + "x " + it.nome + " — R$ " + (preco * qtd).toFixed(2));
      }
    }
  }

  if (!linhas.length) {
    const m = Math.max(0, parseInt(b.maconha, 10) || 0);
    const c = Math.max(0, parseInt(b.cocaina, 10) || 0);
    if (m > 0) linhas.push(m + " g de Prensado");
    if (c > 0) linhas.push(c + " un de MDMA");
    if (b.amostra) linhas.push("1 g de Prensado (amostra grátis)");
  }

  if (!linhas.length) return res.status(400).json({ erro: "Carrinho vazio." });

  const frete = foraRegiao ? 0 : moedaNum(b.frete, 0);
  if (subtotal === 0) subtotal = moedaNum(b.subtotal, moedaNum(b.total, 0));

  const codigo = "CB" + crypto.randomInt(100000, 999999);
  const segredo = crypto.randomBytes(12).toString("hex");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    let desconto = 0;
    let cupomAplicado = null;
    if (cupomCod) {
      const cRes = await client.query(
        "SELECT codigo, usuario_id, valor, usado FROM cupons WHERE codigo = $1 FOR UPDATE",
        [cupomCod]
      );
      const c = cRes.rows[0];
      const donoOk = !c?.usuario_id || (usuario && c.usuario_id === usuario.id);
      if (c && !c.usado && donoOk) {
        desconto = Math.min(subtotal, Number(c.valor || 0));
        cupomAplicado = c.codigo;
        await client.query("UPDATE cupons SET usado = TRUE WHERE codigo = $1", [c.codigo]);
      }
    }

    const total = Math.max(0, Math.round((subtotal - desconto + frete) * 100) / 100);

    const r = await client.query(
      `INSERT INTO pedidos
         (codigo, segredo, usuario_id, nome, telefone, endereco, cep, bairro, fora_regiao,
          itens, subtotal, desconto, cupom_usado, frete, total, obs)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETUR id, codigo, segredo, criado_em`,
      [
        codigo, segredo, usuario ? usuario.id : null, nome, telefone, enderecoJson,
        cep, bairro, foraRegiao, linhas.join("\n"),
        subtotal, desconto, cupomAplicado, frete, total, obs
      ]
    );

    await client.query("COMMIT");

    const freteMsg = foraRegiao
      ? "a combinar no WhatsApp"
      : (frete === 0 ? "grátis" : "R$ " + frete.toFixed(2));

    avisaTelegram(
      "<b>Pedido novo</b> " + codigo + "\n" + nome +
      (usuario ? " (conta #" + usuario.id + ")" : " (sem login)") +
      (telefone ? " — " + telefone : "") +
      (bairro ? "\nBairro: " + bairro : "") +
      "\n\n" + linhas.join("\n") +
      (desconto > 0 ? "\nCupom " + cupomAplicado + ": -R$ " + desconto.toFixed(2) : "") +
      "\nFrete: " + freteMsg +
      "\nTotal: R$ " + total.toFixed(2) +
      (obs ? "\nObs: " + obs : "")
    );

    res.status(201).json({
      id: r.rows[0].id,
      codigo: r.rows[0].codigo,
      segredo: r.rows[0].segredo,
      subtotal: subtotal,
      desconto: desconto,
      cupom_usado: cupomAplicado,
      frete: frete,
      fora_regiao: foraRegiao,
      total: total,
      elegivel_ranking: Boolean(usuario)
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(function () {});
    console.error("pedido", err);
    res.status(500).json({ erro: "Não deu pra registrar o pedido." });
  } finally {
    client.release();
  }
}

app.post("/api/pedidos", criarPedido);
app.post("/api/pedido", criarPedido);

app.get("/api/pedido/:codigo", async function (req, res) {
  const codigo = String(req.params.codigo || "").trim().toUpperCase();
  const segredo = String(req.query.s || "").trim();
  if (!codigo || !segredo) return res.status(400).json({ erro: "Link incompleto." });
  try {
    const r = await pool.query(
      `SELECT codigo, segredo, nome, endereco, cep, bairro, fora_regiao,
              itens, subtotal, desconto, cupom_usado, frete, total, status, criado_em
       FROM pedidos WHERE codigo = $1`,
      [codigo]
    );
    if (!r.rows.length) return res.status(404).json({ erro: "Pedido não encontrado." });
    const p = r.rows[0];
    if (!p.segredo || !senhaIgual(segredo, p.segredo)) {
      return res.status(403).json({ erro: "Link inválido ou expirado." });
    }
    res.json({
      codigo: p.codigo,
      nome: p.nome,
      endereco: p.endereco,
      cep: p.cep,
      bairro: p.bairro,
      fora_regiao: p.fora_regiao,
      itens: p.itens,
      subtotal: Number(p.subtotal || 0),
      desconto: Number(p.desconto || 0),
      cupom_usado: p.cupom_usado,
      frete: Number(p.frete || 0),
      total: Number(p.total || 0),
      status: p.status,
      criado_em: p.criado_em
    });
  } catch (err) {
    console.error("rastreio", err.message);
    res.status(500).json({ erro: "Erro ao buscar pedido." });
  }
});

/* ---------- cupons ---------- */
app.get("/api/cupom/:codigo", async function (req, res) {
  const cod = String(req.params.codigo || "").trim().toUpperCase();
  if (!cod) return res.status(400).json({ valido: false });
  try {
    const usuario = await usuarioDaSessao(req);
    const r = await pool.query(
      "SELECT codigo, usuario_id, valor, usado FROM cupons WHERE codigo = $1", [cod]);
    const c = r.rows[0];
    if (!c || c.usado) return res.json({ valido: false });
    if (c.usuario_id && (!usuario || usuario.id !== c.usuario_id)) {
      return res.json({ valido: false, erro: "Cupom pertence a outra conta." });
    }
    res.json({ valido: true, valor: Number(c.valor || 2) });
  } catch (err) {
    res.status(500).json({ valido: false });
  }
});

/* ---------- estoque público ---------- */
app.get("/api/estoque", async function (req, res) {
  try {
    const r = await pool.query("SELECT produto, unidades FROM estoque_produtos");
    const out = {};
    r.rows.forEach(function (l) { out[l.produto] = l.unidades; });
    res.json(out);
  } catch (err) {
    res.status(500).json({ erro: "Erro ao ler o estoque." });
  }
});

/* ---------- chat ---------- */
const ultimoAviso = {};

app.get("/api/chat", async function (req, res) {
  const chave = String(req.query.chave || "").trim().slice(0, 40);
  const desde = Math.max(0, parseInt(req.query.desde, 10) || 0);
  if (!chave) return res.status(400).json({ erro: "Falta a chave." });
  try {
    const r = await pool.query(
      `SELECT id, de, texto, criado_em FROM mensagens
       WHERE chave = $1 AND id > $2 ORDER BY id ASC LIMIT 60`,
      [chave, desde]);
    res.json({ mensagens: r.rows });
  } catch (err) {
    console.error("chat get", err.message);
    res.status(500).json({ erro: "Erro ao ler a conversa." });
  }
});

app.post("/api/chat", async function (req, res) {
  const body = req.body || {};
  const chave = String(body.chave || "").trim().slice(0, 40);
  const texto = String(body.texto || "").trim().slice(0, 400);
  const nome = String(body.nome || "").trim().slice(0, 40);
  if (!chave || !texto) return res.status(400).json({ erro: "Mensagem vazia." });
  try {
    const r = await pool.query(
      `INSERT INTO mensagens (chave, de, nome, texto)
       VALUES ($1, 'cliente', $2, $3) RETURNING id, criado_em`,
      [chave, nome, texto]);
    const agora = Date.now();
    if (!ultimoAviso[chave] || agora - ultimoAviso[chave] > 20000) {
      ultimoAviso[chave] = agora;
      avisaTelegram("<b>Chat do site</b>" + (nome ? " — " + nome : "") +
        "\n" + texto + "\n\n<code>" + chave + "</code>");
    }
    res.status(201).json({ id: r.rows[0].id, criado_em: r.rows[0].criado_em });
  } catch (err) {
    console.error("chat post", err.message);
    res.status(500).json({ erro: "Não deu pra enviar.", detalhe: err.message });
  }
});

/* ---------- ranking mensal (Top 3) ---------- */
app.get("/api/ranking", async function (req, res) {
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || ""))
    ? String(req.query.mes)
    : mesAtualSP();
  try {
    const fechado = await pool.query(
      "SELECT mes, top3, fechado_em FROM ranking_fechos WHERE mes = $1", [mes]);
    if (fechado.rows.length) {
      return res.json({
        mes: mes,
        fechado: true,
        fechado_em: fechado.rows[0].fechado_em,
        top3: fechado.rows[0].top3
      });
    }
    const top3 = await calcularTop3Mes(mes);
    res.json({ mes: mes, fechado: false, top3: top3 });
  } catch (err) {
    console.error("ranking", err.message);
    res.status(500).json({ erro: "Erro no ranking." });
  }
});

app.post("/api/admin/ranking/fechar", exigeAdmin, async function (req, res) {
  const mes = /^\d{4}-\d{2}$/.test(String(req.body?.mes || ""))
    ? String(req.body.mes)
    : mesAtualSP();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existente = await client.query(
      "SELECT mes, top3, fechado_em FROM ranking_fechos WHERE mes = $1", [mes]);
    if (existente.rows.length) {
      await client.query("COMMIT");
      return res.json({ mes: mes, ja_fechado: true, top3: existente.rows[0].top3 });
    }

    const top3 = await calcularTop3Mes(mes);
    const premiados = [];
    for (const entry of top3) {
      let cupomCodigo = null;
      const cupomValor = entry.posicao === 2 ? 20 : (entry.posicao === 3 ? 10 : 0);
      if (cupomValor > 0) {
        cupomCodigo = "CB" + mes.replace("-", "") + "P" + entry.posicao + "-" +
          crypto.randomBytes(2).toString("hex").toUpperCase();
        await client.query(
          `INSERT INTO cupons (codigo, usuario_id, motivo, valor, usado)
           VALUES ($1, $2, $3, $4, FALSE)`,
          [cupomCodigo, entry.usuario_id, "ranking_" + mes + "_" + entry.posicao + "o", cupomValor]
        );
      }
      premiados.push({
        posicao: entry.posicao,
        nome: entry.nome,
        total: entry.total,
        pedidos: entry.pedidos,
        recompensa: entry.recompensa,
        cupom: cupomCodigo
      });
    }

    await client.query(
      "INSERT INTO ranking_fechos (mes, top3) VALUES ($1, $2::jsonb)",
      [mes, JSON.stringify(premiados)]
    );
    await client.query("COMMIT");

    res.status(201).json({ mes: mes, fechado: true, top3: premiados });
  } catch (err) {
    await client.query("ROLLBACK").catch(function () {});
    console.error("fechar ranking", err.message);
    res.status(500).json({ erro: "Erro ao fechar o ranking." });
  } finally {
    client.release();
  }
});

/* ---------- diário ---------- */
app.get("/api/diario", async function (req, res) {
  try {
    const r = await pool.query(
      "SELECT texto, criado_em FROM diario ORDER BY id DESC LIMIT 30");
    res.json(r.rows.map(function (l) {
      const d = new Date(l.criado_em);
      return {
        texto: l.texto,
        quando: ("0" + d.getDate()).slice(-2) + "/" +
                ("0" + (d.getMonth() + 1)).slice(-2)
      };
    }));
  } catch (err) {
    res.status(500).json({ erro: "Erro no diário." });
  }
});

/* ---------- avaliações ---------- */
app.get("/api/avaliacoes", async function (req, res) {
  try {
    const r = await pool.query(
      `SELECT nome, nota, comentario, criado_em FROM avaliacoes
       ORDER BY id DESC LIMIT 20`);
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ erro: "Erro nas avaliações." });
  }
});

async function salvarAvaliacao(req, res) {
  const pedido = String(req.body.pedido || "").trim().slice(0, 16);
  const nota = Math.max(1, Math.min(5, parseInt(req.body.nota, 10) || 0));
  const comentario = String(req.body.comentario || req.body.texto || "").trim().slice(0, 240);
  if (!nota) return res.status(400).json({ erro: "Falta a nota." });
  try {
    let nome = "Cliente";
    let uid = null;
    let cod = pedido ? pedido.toUpperCase() : null;
    if (cod) {
      const p = await pool.query(
        "SELECT codigo, nome, usuario_id FROM pedidos WHERE codigo = $1", [cod]);
      if (p.rows.length) {
        cod = p.rows[0].codigo;
        nome = p.rows[0].nome.split(" ")[0];
        uid = p.rows[0].usuario_id;
      }
    }
    await pool.query(
      "INSERT INTO avaliacoes (pedido, nome, nota, comentario) VALUES ($1, $2, $3, $4)",
      [cod, nome, nota, comentario]);
    const cupom = "CB-" + crypto.randomBytes(3).toString("hex").toUpperCase();
    await pool.query(
      "INSERT INTO cupons (codigo, usuario_id, motivo, valor) VALUES ($1, $2, 'avaliacao', 2)",
      [cupom, uid]);
    res.status(201).json({ ok: true, cupom: cupom });
  } catch (err) {
    res.status(500).json({ erro: "Não deu pra salvar a avaliação." });
  }
}

app.post("/api/avaliacao", salvarAvaliacao);
app.post("/api/avaliacoes", salvarAvaliacao);

/* ---------- lotes ---------- */
app.get("/api/lotes", async function (req, res) {
  try {
    const r = await pool.query(
      "SELECT * FROM lotes WHERE ativo = TRUE ORDER BY id DESC");
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ erro: "Erro nos lotes." });
  }
});

/* ---------- painel: pedidos ---------- */
app.get("/api/admin/pedidos", exigeAdmin, async function (req, res) {
  try {
    const r = await pool.query(
      "SELECT * FROM pedidos ORDER BY criado_em DESC LIMIT 200");
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ erro: "Erro ao listar pedidos." });
  }
});

app.post("/api/admin/status", exigeAdmin, async function (req, res) {
  const codigo = String(req.body.codigo || "").trim().toUpperCase();
  const status = String(req.body.status || "").trim().toLowerCase();
  if (!codigo || STATUS_VALIDOS.indexOf(status) === -1) {
    return res.status(400).json({ erro: "Dados inválidos." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const p = await client.query(
      "SELECT id, usuario_id, nome, total, status FROM pedidos WHERE codigo = $1 FOR UPDATE",
      [codigo]);
    if (!p.rows.length) {
      await client.query("ROLLBACK");
      return res.status(404).json({ erro: "Pedido não existe." });
    }
    const antes = p.rows[0];
    await client.query("UPDATE pedidos SET status = $1 WHERE id = $2", [status, antes.id]);

    const contavaAntes = STATUS_CONTAM_RANKING.indexOf(antes.status) !== -1;
    const contaAgora = STATUS_CONTAM_RANKING.indexOf(status) !== -1;

    if (antes.usuario_id && !contavaAntes && contaAgora) {
      await client.query(
        "UPDATE usuarios SET total_gasto = total_gasto + $1 WHERE id = $2",
        [antes.total, antes.usuario_id]);
    } else if (antes.usuario_id && contavaAntes && !contaAgora) {
      await client.query(
        "UPDATE usuarios SET total_gasto = GREATEST(0, total_gasto - $1) WHERE id = $2",
        [antes.total, antes.usuario_id]);
    }
    await client.query("COMMIT");
    res.json({ ok: true, codigo: codigo, status: status });
  } catch (err) {
    await client.query("ROLLBACK").catch(function () {});
    res.status(500).json({ erro: "Erro ao mudar o status." });
  } finally {
    client.release();
  }
});

/* ---------- painel: estoque ---------- */
app.post("/api/admin/estoque", exigeAdmin, async function (req, res) {
  const produto = String(req.body.produto || "").trim().toLowerCase();
  const unidades = Math.max(0, parseInt(req.body.unidades, 10) || 0);
  if (!produto) return res.status(400).json({ erro: "Falta o produto." });
  try {
    await pool.query(
      `INSERT INTO estoque_produtos (produto, unidades) VALUES ($1, $2)
       ON CONFLICT (produto) DO UPDATE SET unidades = $2`,
      [produto, unidades]);
    res.json({ ok: true, produto: produto, unidades: unidades });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao gravar o estoque." });
  }
});

/* ---------- painel: diário ---------- */
app.post("/api/admin/diario", exigeAdmin, async function (req, res) {
  const texto = String(req.body.texto || "").trim().slice(0, 400);
  if (!texto) return res.status(400).json({ erro: "Texto vazio." });
  try {
    await pool.query("INSERT INTO diario (texto) VALUES ($1)", [texto]);
    res.status(201).json({ ok: true });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao gravar no diário." });
  }
});

/* ---------- painel: cupom ---------- */
app.post("/api/admin/cupom", exigeAdmin, async function (req, res) {
  const valor = Math.max(1, Math.min(50, parseFloat(req.body.valor) || 2));
  const codigo = "CB-" + crypto.randomBytes(3).toString("hex").toUpperCase();
  try {
    await pool.query(
      "INSERT INTO cupons (codigo, motivo, valor) VALUES ($1, 'admin', $2)",
      [codigo, valor]);
    res.status(201).json({ ok: true, codigo: codigo, valor: valor });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao criar o cupom." });
  }
});

/* ---------- painel: conversas ---------- */
app.get("/api/admin/chat", exigeAdmin, async function (req, res) {
  try {
    const r = await pool.query(`
      SELECT m.chave,
             m.chave AS titulo,
             MAX(m.criado_em) AS ultima,
             MAX(m.criado_em) AS criado_em,
             COALESCE(NULLIF(MAX(m.nome), ''), m.chave) AS nome,
             (SELECT texto FROM mensagens x
              WHERE x.chave = m.chave ORDER BY x.id DESC LIMIT 1) AS texto,
             COUNT(*)::int AS total
      FROM mensagens m
      WHERE m.chave IS NOT NULL AND m.chave <> ''
      GROUP BY m.chave
      ORDER BY ultima DESC NULLS LAST
      LIMIT 60`);
    res.json(r.rows);
  } catch (err) {
    console.error("admin chat list", err.message);
    res.status(500).json({ erro: "Erro ao listar conversas." });
  }
});

app.get("/api/admin/chat/:chave", exigeAdmin, async function (req, res) {
  try {
    const r = await pool.query(
      `SELECT id, de, nome, texto, criado_em FROM mensagens
       WHERE chave = $1 ORDER BY id ASC LIMIT 300`,
      [String(req.params.chave).trim().slice(0, 40)]);
    res.json({ mensagens: r.rows });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao ler a conversa." });
  }
});

app.post("/api/admin/chat/:chave", exigeAdmin, async function (req, res) {
  const chave = String(req.params.chave).trim().slice(0, 40);
  const texto = String((req.body && req.body.texto) || "").trim().slice(0, 400);
  if (!texto) return res.status(400).json({ erro: "Mensagem vazia." });
  try {
    const r = await pool.query(
      `INSERT INTO mensagens (chave, de, texto)
       VALUES ($1, 'loja', $2) RETURNING id, criado_em`,
      [chave, texto]);
    res.status(201).json({ id: r.rows[0].id, criado_em: r.rows[0].criado_em });
  } catch (err) {
    res.status(500).json({ erro: "Não deu pra responder." });
  }
});

/* ---------- painel: manutenção e wipe total ---------- */
app.post("/api/admin/apagar-tudo", exigeAdmin, async function (req, res) {
  if (String(req.body.confirmacao || "") !== "APAGAR TUDO") {
    return res.status(400).json({ erro: "Escreve APAGAR TUDO pra confirmar." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`
      TRUNCATE TABLE
        pedidos,
        mensagens,
        sessoes,
        usuarios,
        estoque_produtos,
        avaliacoes,
        cupons,
        ranking_fechos,
        diario,
        lotes
      RESTART IDENTITY CASCADE
    `);
    await client.query(`
      INSERT INTO config_sistema (chave, valor)
      VALUES ('modo_manutencao', '1')
      ON CONFLICT (chave) DO UPDATE SET valor = '1'
    `);
    await client.query("COMMIT");

    modoManutencao = true;
    tentativas.clear();
    Object.keys(ultimoAviso).forEach(function (k) { delete ultimoAviso[k]; });

    res.json({ ok: true, manutencao: true, zerado: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(function () {});
    console.error("apagar-tudo", err.message);
    res.status(500).json({ erro: "Erro ao apagar tudo." });
  } finally {
    client.release();
  }
});

app.post("/api/admin/religar", exigeAdmin, async function (req, res) {
  const senha = String((req.body && req.body.senha) || "");
  if (!RELIGAR_SENHA) {
    return res.status(500).json({ erro: "RELIGAR_SENHA não configurada no servidor." });
  }
  if (!senhaIgual(senha, RELIGAR_SENHA)) {
    return res.status(403).json({ erro: "Senha de religar inválida." });
  }
  try {
    await pool.query(`
      INSERT INTO estoque_produtos (produto, unidades) VALUES
        ('prensado', 0), ('mdma', 0), ('kit', 0)
      ON CONFLICT (produto) DO NOTHING
    `);
    await pool.query(`
      INSERT INTO config_sistema (chave, valor)
      VALUES ('modo_manutencao', '0')
      ON CONFLICT (chave) DO UPDATE SET valor = '0'
    `);
    modoManutencao = false;
    res.json({ ok: true, manutencao: false, religado_em: new Date().toISOString() });
  } catch (err) {
    console.error("religar", err.message);
    res.status(500).json({ erro: "Erro ao religar o site." });
  }
});

/* ---------- raiz e 404 ---------- */
app.get("/", function (req, res) {
  res.json({ ok: true, servico: "cabo-brisa-api", manutencao: modoManutencao });
});

app.use("/api", function (req, res) {
  res.status(404).json({ erro: "Rota não encontrada." });
});

criaTabelas()
  .then(function () {
    app.listen(PORT, function () {
      console.log("API no ar na porta " + PORT);
    });
  })
  .catch(function (err) {
    console.error("Falha ao preparar o banco:", err);
    process.exit(1);
  });
