/* Cabo Brisa — servidor
   Serve o site (index.html, assets, imagens) e a API: pedidos,
   estoque, painel do admin e contas (cadastro, login, sessão por
   cookie e saída). Sem framework além do express e do driver do
   Postgres: senha com scrypt, sessão com token aleatório, cookie
   httpOnly. */
const path = require("path");
const express = require("express");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 10000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const SITE_ORIGIN = process.env.SITE_ORIGIN || "https://cabostore.de";
const TG_TOKEN = process.env.TELEGRAM_TOKEN || "";
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || "";
const PROD = process.env.NODE_ENV !== "development";
const RAIZ = __dirname;

app.set("trust proxy", 1);
app.use(express.json({ limit: "64kb" }));

/* ---------- CORS com credenciais ----------
   O site e a API ficam no mesmo domínio, mas o cookie de sessão
   também vale vindo de www e de api. Só viaja se a origem for
   liberada e Access-Control-Allow-Credentials estiver ligado. */
const ORIGENS = [
  SITE_ORIGIN,
  "https://www.cabostore.de",
  "https://api.cabostore.de",
  "http://localhost:3000",
  "http://localhost:5500",
  "http://127.0.0.1:5500"
];
app.use(function (req, res, next) {
  const o = req.headers.origin;
  if (o && ORIGENS.indexOf(o) !== -1) {
    res.setHeader("Access-Control-Allow-Origin", o);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-token");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

/* ---------- Cookies na mão (sem dependência extra) ---------- */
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
    "; Path=/; HttpOnly; SameSite=Lax" + (PROD ? "; Secure" : "") +
    "; Max-Age=" + maxAgeSeg);
}
function limpaCookie(res, nome) {
  res.append("Set-Cookie", nome + "=; Path=/; HttpOnly; SameSite=Lax" +
    (PROD ? "; Secure" : "") + "; Max-Age=0");
}

/* ---------- Site: arquivos estáticos ----------
   HTML sempre revalidado (para deploy novo aparecer na hora) e
   imagens com cache longo (para a fachada não piscar toda visita).
   Vem antes das rotas da API porque caminho de arquivo sempre
   ganha; nenhuma rota começa com nome de arquivo. */
app.use(express.static(RAIZ, {
  index: "index.html",
  extensions: ["html"],
  dotfiles: "ignore",
  setHeaders: function (res, arquivo) {
    if (/index\.html$/i.test(arquivo)) {
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
    } else if (/\.(jpe?g|png|webp|avif|gif|svg|ico)$/i.test(arquivo)) {
      res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
    } else if (/\.(js|css|woff2?|ttf|otf)$/i.test(arquivo)) {
      res.setHeader("Cache-Control", "public, max-age=86400");
    }
  }
}));

/* ---------- Banco ---------- */
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.indexOf("localhost") === -1
    ? { rejectUnauthorized: false } : false
});

/* Colunas que o código usa. Se a tabela já existir com outro
   formato (o caso do estoque antigo), isto acrescenta o que falta
   sem apagar nada e sem derrubar o boot. */
async function garanteColunas(tabela, colunas) {
  for (const c of colunas) {
    try {
      await pool.query(
        "ALTER TABLE " + tabela + " ADD COLUMN IF NOT EXISTS " + c);
    } catch (e) { /* tabela ainda não existe: o CREATE cuida */ }
  }
}

async function criaTabelas() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pedidos (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      telefone TEXT,
      endereco TEXT,
      itens TEXT NOT NULL,
      total NUMERIC(10,2) NOT NULL DEFAULT 0,
      obs TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await garanteColunas("pedidos", [
    "nome TEXT", "telefone TEXT", "endereco TEXT", "itens TEXT",
    "total NUMERIC(10,2) DEFAULT 0", "obs TEXT",
    "criado_em TIMESTAMPTZ DEFAULT NOW()"
  ]);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      senha TEXT NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sessoes (
      token TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expira_em TIMESTAMPTZ NOT NULL
    );
  `);

  /* Estoque em tabela própria: a antiga `estoque` tinha outro
     formato (uma coluna por produto) e quebrava o upsert por
     `produto`. Aqui nada encosta nela. */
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

  await migraEstoqueAntigo();
}

/* Traz pro formato novo o que já estiver cadastrado na tabela
   antiga, seja qual for o formato dela. Nunca sobrescreve um
   número maior já existente. Falha aqui não derruba o boot. */
async function migraEstoqueAntigo() {
  try {
    const cols = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'estoque'`);
    const nomes = cols.rows.map(function (r) { return r.column_name; });
    if (!nomes.length) return;

    if (nomes.indexOf("produto") !== -1 && nomes.indexOf("unidades") !== -1) {
      await pool.query(`
        INSERT INTO estoque_produtos (produto, unidades)
        SELECT produto, COALESCE(unidades, 0) FROM estoque
        WHERE produto IS NOT NULL
        ON CONFLICT (produto) DO UPDATE
          SET unidades = GREATEST(estoque_produtos.unidades, EXCLUDED.unidades);
      `);
      console.log("estoque antigo migrado (formato produto/unidades)");
      return;
    }

    const mapa = { prensado: "prensado", mdma: "mdma", cocaina: "mdma", kit: "kit" };
    const achadas = Object.keys(mapa).filter(function (c) {
      return nomes.indexOf(c) !== -1;
    });
    if (!achadas.length) return;

    const r = await pool.query(
      "SELECT " + achadas.join(", ") + " FROM estoque LIMIT 1");
    if (!r.rows.length) return;
    for (const c of achadas) {
      const n = parseInt(r.rows[0][c], 10) || 0;
      await pool.query(
        `INSERT INTO estoque_produtos (produto, unidades) VALUES ($1, $2)
         ON CONFLICT (produto) DO UPDATE
           SET unidades = GREATEST(estoque_produtos.unidades, EXCLUDED.unidades)`,
        [mapa[c], n]);
    }
    console.log("estoque antigo migrado (colunas por produto)");
  } catch (e) {
    console.warn("migração de estoque ignorada:", e.message);
  }
}

/* ---------- Senha e sessão ---------- */
function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString("hex");
  const h = crypto.scryptSync(senha, salt, 64).toString("hex");
  return salt + ":" + h;
}
function confereSenha(senha, guardado) {
  const partes = String(guardado || "").split(":");
  if (partes.length !== 2) return false;
  const teste = crypto.scryptSync(senha, partes[0], 64);
  const original = Buffer.from(partes[1], "hex");
  if (original.length !== teste.length) return false;
  return crypto.timingSafeEqual(original, teste);
}
const DIAS_SESSAO = 30;
async function abreSessao(res, usuarioId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expira = new Date(Date.now() + DIAS_SESSAO * 86400000);
  await pool.query(
    "INSERT INTO sessoes (token, usuario_id, expira_em) VALUES ($1,$2,$3)",
    [token, usuarioId, expira]
  );
  setCookie(res, "cb_sessao", token, DIAS_SESSAO * 86400);
}
async function usuarioDaSessao(req) {
  const token = lerCookies(req).cb_sessao;
  if (!token) return null;
  const r = await pool.query(
    `SELECT u.id, u.nome, u.email FROM sessoes s
     JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.token = $1 AND s.expira_em > NOW()`,
    [token]
  );
  return r.rows[0] || null;
}
function semAcentoEmail(email) {
  return String(email || "").trim().toLowerCase();
}

/* ---------- Telegram ---------- */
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

/* ---------- Contas ---------- */
app.post("/api/cadastro", async function (req, res) {
  const nome = String(req.body.nome || "").trim().slice(0, 40);
  const email = semAcentoEmail(req.body.email);
  const senha = String(req.body.senha || "");
  if (nome.length < 2) return res.status(400).json({ erro: "Escreve seu nome." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ erro: "E-mail inválido." });
  }
  if (senha.length < 4) {
    return res.status(400).json({ erro: "A senha precisa de pelo menos 4 caracteres." });
  }
  try {
    const r = await pool.query(
      `INSERT INTO usuarios (nome, email, senha) VALUES ($1,$2,$3)
       RETURNING id, nome, email`,
      [nome, email, hashSenha(senha)]
    );
    const u = r.rows[0];
    await abreSessao(res, u.id);
    res.status(201).json({ usuario: u });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ erro: "Esse e-mail já tem conta." });
    }
    console.error("cadastro", err);
    res.status(500).json({ erro: "Não deu pra criar a conta agora." });
  }
});

app.post("/api/login", async function (req, res) {
  const email = semAcentoEmail(req.body.email);
  const senha = String(req.body.senha || "");
  if (!email || !senha) {
    return res.status(400).json({ erro: "Preenche e-mail e senha." });
  }
  try {
    const r = await pool.query(
      "SELECT id, nome, email, senha FROM usuarios WHERE email = $1", [email]);
    const u = r.rows[0];
    if (!u || !confereSenha(senha, u.senha)) {
      return res.status(401).json({ erro: "E-mail ou senha não conferem." });
    }
    await abreSessao(res, u.id);
    res.json({ usuario: { id: u.id, nome: u.nome, email: u.email } });
  } catch (err) {
    console.error("login", err);
    res.status(500).json({ erro: "Não deu pra entrar agora." });
  }
});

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

/* ---------- Pedidos ---------- */
app.post("/api/pedidos", async function (req, res) {
  const b = req.body || {};
  const nome = String(b.nome || "").trim().slice(0, 60);
  const telefone = String(b.telefone || "").trim().slice(0, 24);
  const endereco = String(b.endereco || "").trim().slice(0, 200);
  const obs = String(b.obs || "").trim().slice(0, 400);
  const itens = Array.isArray(b.itens) ? b.itens : [];
  if (!nome) return res.status(400).json({ erro: "Falta o nome." });
  if (!itens.length) return res.status(400).json({ erro: "Carrinho vazio." });
  const total = itens.reduce(function (s, i) {
    return s + Number(i.preco || 0) * Number(i.qtd || 0);
  }, 0);
  try {
    const r = await pool.query(
      `INSERT INTO pedidos (nome, telefone, endereco, itens, total, obs)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, criado_em`,
      [nome, telefone, endereco, JSON.stringify(itens), total, obs]
    );
    const linhas = itens.map(function (i) {
      return "• " + Number(i.qtd || 0) + "× " + String(i.nome || "") +
        " — R$ " + (Number(i.preco || 0) * Number(i.qtd || 0)).toFixed(2);
    }).join("\n");
    avisaTelegram(
      "<b>Pedido #" + r.rows[0].id + "</b>\n" + nome +
      (telefone ? "\n" + telefone : "") +
      (endereco ? "\n" + endereco : "") +
      "\n\n" + linhas +
      "\n\nTotal: R$ " + total.toFixed(2) +
      (obs ? "\n\nObs: " + obs : "")
    );
    res.status(201).json({ id: r.rows[0].id, total: total });
  } catch (err) {
    console.error("pedido", err);
    res.status(500).json({ erro: "Não deu pra registrar o pedido." });
  }
});

/* ---------- Estoque ---------- */
app.get("/api/estoque", async function (req, res) {
  try {
    const r = await pool.query(
      "SELECT produto, unidades FROM estoque_produtos");
    const out = {};
    r.rows.forEach(function (l) { out[l.produto] = l.unidades; });
    res.json(out);
  } catch (err) {
    res.status(500).json({ erro: "Erro ao ler o estoque." });
  }
});

/* ---------- Admin ---------- */
function ehAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const t = req.headers["x-admin-token"] || req.query.token;
  return t === ADMIN_TOKEN;
}
function exigeAdmin(req, res, next) {
  if (!ehAdmin(req)) return res.status(401).json({ erro: "Token inválido." });
  next();
}

app.get("/api/admin/pedidos", exigeAdmin, async function (req, res) {
  try {
    const r = await pool.query(
      "SELECT * FROM pedidos ORDER BY criado_em DESC LIMIT 200");
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ erro: "Erro ao listar pedidos." });
  }
});

app.post("/api/admin/estoque", exigeAdmin, async function (req, res) {
  const produto = String(req.body.produto || "").trim();
  const unidades = Math.max(0, parseInt(req.body.unidades, 10) || 0);
  if (!produto) return res.status(400).json({ erro: "Falta o produto." });
  try {
    await pool.query(
      `INSERT INTO estoque_produtos (produto, unidades) VALUES ($1,$2)
       ON CONFLICT (produto) DO UPDATE SET unidades = $2`,
      [produto, unidades]
    );
    res.json({ ok: true, produto: produto, unidades: unidades });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao gravar o estoque." });
  }
});

app.post("/api/admin/apagar-tudo", exigeAdmin, async function (req, res) {
  if (String(req.body.confirmacao || "") !== "APAGAR TUDO") {
    return res.status(400).json({ erro: "Escreve APAGAR TUDO pra confirmar." });
  }
  try {
    await pool.query("TRUNCATE pedidos RESTART IDENTITY");
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ erro: "Erro ao apagar." });
  }
});

app.post("/api/admin/religar", exigeAdmin, async function (req, res) {
  res.json({ ok: true, religado_em: new Date().toISOString() });
});

/* Rota de API que não existe responde JSON, não HTML */
app.use("/api", function (req, res) {
  res.status(404).json({ erro: "Rota não encontrada." });
});

/* Qualquer outro caminho cai no site (funciona em Express 4 e 5) */
app.use(function (req, res, next) {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  res.sendFile(path.join(RAIZ, "index.html"), function (err) {
    if (err) next(err);
  });
});

/* O servidor sobe mesmo se a preparação do banco falhar: assim a
   API responde (e o log mostra o motivo) em vez de o deploy morrer
   calado com status 1. */
criaTabelas()
  .catch(function (err) {
    console.error("Falha ao preparar o banco:", err.message);
  })
  .then(function () {
    app.listen(PORT, function () {
      console.log("No ar na porta " + PORT);
    });
  });
