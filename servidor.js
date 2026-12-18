/* ===== Cabo Brisa — servidor v15 (PostgreSQL) ===== */
/* Atenção: a coluna `cocaina` guarda UNIDADES de MDMA desde a v15. */

const express = require('express');
const { Pool, types } = require('pg');
const bcrypt = require('bcryptjs');
const cookie = require('cookie-parser');
const crypto = require('crypto');

types.setTypeParser(20, v => Number(v));
types.setTypeParser(1700, v => parseFloat(v));

const app = express();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('sslmode')
    ? undefined
    : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000
});

const NL = String.fromCharCode(10);
const ADMIN = process.env.ADMIN || process.env.ADMIN_TOKEN || '';
const PORT = process.env.PORT || 3000;

const PERMITIDAS = [
  'https://cabostore.de',
  'https://www.cabostore.de',
  'https://api.cabostore.de'
];

const STATUS_VALIDOS = [
  'aguardando pix', 'pix confirmado', 'motoboy chamado',
  'a caminho', 'entregue', 'cancelado'
];

const TABELAS = ['usuarios', 'pedidos', 'avaliacoes', 'conversas', 'mensagens',
  'estoque', 'cupons', 'diario', 'lotes', 'destaques'];

const ah = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e);
  if (!res.headersSent) res.status(500).json({ erro: 'servidor' });
});

app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use(cookie());

app.use((req, res, next) => {
  const origem = req.headers.origin;
  if (origem && PERMITIDAS.indexOf(origem) >= 0) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

/* ---------- bloqueio quando o site está fora do ar ---------- */

app.use(async (req, res, next) => {
  if (!req.path.startsWith('/api')) return next();
  if (req.path.startsWith('/api/admin')) return next();
  if (req.path === '/api' || req.path === '/api/estado') return next();
  try {
    const s = (await pool.query("SELECT valor FROM sistema WHERE chave = 'fora_do_ar'")).rows[0];
    if (s && s.valor === '1') return res.status(503).json({ erro: 'fora do ar' });
  } catch (e) {}
  next();
});

/* ---------- arquivos estáticos ---------- */

app.use((req, res, next) => {
  if (/\.db$|^\/(server|index)\.js$|^\/package(-lock)?\.json$|^\/node_modules\//.test(req.path)) {
    return res.status(404).send('Não encontrado');
  }
  next();
});

app.use(express.static(__dirname, { dotfiles: 'ignore', extensions: ['html'] }));

/* ---------- schema ---------- */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY, nome TEXT NOT NULL, zap TEXT, email TEXT UNIQUE NOT NULL,
  senha TEXT NOT NULL, indicado_por TEXT, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS pedidos (
  id SERIAL PRIMARY KEY, codigo TEXT NOT NULL, senha TEXT NOT NULL,
  usuario_id INTEGER, maconha NUMERIC(10,2) DEFAULT 0, cocaina NUMERIC(10,2) DEFAULT 0,
  amostra INTEGER DEFAULT 0, endereco TEXT, cep TEXT, cupom TEXT,
  indicacao TEXT, total NUMERIC(10,2) DEFAULT 0, status TEXT NOT NULL, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS avaliacoes (
  id SERIAL PRIMARY KEY, usuario_id INTEGER, nome TEXT, nota INTEGER NOT NULL,
  texto TEXT, pedido TEXT, verificado INTEGER DEFAULT 0, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS conversas (
  id SERIAL PRIMARY KEY, usuario_id INTEGER, aberta_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS mensagens (
  id SERIAL PRIMARY KEY, conversa_id INTEGER NOT NULL, de TEXT NOT NULL,
  texto TEXT NOT NULL, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS estoque (
  id SERIAL PRIMARY KEY, maconha NUMERIC(10,2) NOT NULL, cocaina NUMERIC(10,2) NOT NULL);
CREATE TABLE IF NOT EXISTS cupons (
  codigo TEXT PRIMARY KEY, usos INTEGER DEFAULT 0, limite INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS diario (
  id SERIAL PRIMARY KEY, texto TEXT NOT NULL, quando TEXT, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS lotes (
  id SERIAL PRIMARY KEY, titulo TEXT, foto TEXT, texto TEXT, preco_g NUMERIC(10,2),
  criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS destaques (
  id SERIAL PRIMARY KEY, nome TEXT NOT NULL, g INTEGER DEFAULT 0, criado_em BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS sistema (chave TEXT PRIMARY KEY, valor TEXT);
CREATE INDEX IF NOT EXISTS ix_pedidos_codigo ON pedidos (codigo);
CREATE INDEX IF NOT EXISTS ix_mensagens_conversa ON mensagens (conversa_id);
`;

async function iniciarBanco() {
  await pool.query(SCHEMA);
  await pool.query('ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS nome TEXT');
  await pool.query('ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS zap TEXT');
  await pool.query('ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS itens TEXT');
  await pool.query('INSERT INTO estoque (id, maconha, cocaina) VALUES (1, 1000, 200) ON CONFLICT (id) DO NOTHING');

  const agora = Date.now();
  await pool.query(`INSERT INTO diario (texto, quando, criado_em)
    SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM diario)`,
    ['Lote novo entrou, prensado a R$ 5 o grama.', 'hoje', agora]);
  await pool.query(`INSERT INTO diario (texto, quando, criado_em)
    SELECT $1, $2, $3 WHERE (SELECT COUNT(*) FROM diario) < 2`,
    ['Primeira compra agora tem 1 g de amostra grátis.', 'esta semana', agora]);
}

/* ---------- helpers ---------- */

function avisarTelegram(texto) {
  const token = process.env.TELEGRAM_TOKEN;
  const destino = process.env.TELEGRAM_CHAT;
  if (!token || !destino) return;
  fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: destino, text: texto, disable_web_page_preview: true })
  }).then(r => { if (!r.ok) return r.text().then(t => console.log('tg', r.status, t)); })
    .catch(e => console.log('tg', e.message));
}

async function usuarioDoReq(req) {
  const t = req.cookies && req.cookies.cb;
  if (!t) return null;
  const s = (await pool.query('SELECT usuario_id FROM sessoes WHERE token = $1', [t])).rows[0];
  if (!s) return null;
  return (await pool.query('SELECT id, nome, zap, email, indicado_por FROM usuarios WHERE id = $1', [s.usuario_id])).rows[0] || null;
}

function tokenAdmin(req) {
  return req.query.admin || req.headers['x-admin-token'] || '';
}

function exigirAdmin(req, res) {
  if (!ADMIN || tokenAdmin(req) !== ADMIN) {
    res.status(403).json({ erro: 'sem acesso' });
    return false;
  }
  return true;
}

function codigoPedido() {
  const l = 'ABCDEFGHJKLMNPQRSTUVWXYZ', n = '23456789';
  let a = '';
  for (let i = 0; i < 3; i++) a += l[crypto.randomInt(l.length)];
  for (let j = 0; j < 2; j++) a += n[crypto.randomInt(n.length)];
  return a;
}

function senhaPedido() { return crypto.randomBytes(2).toString('hex'); }

/* ---------- contas ---------- */

app.post('/api/cadastro', ah(async (req, res) => {
  const { nome, zap, email, senha, indicacao } = req.body || {};
  if (!nome || !email || !senha || senha.length < 6) return res.status(400).json({ erro: 'dados' });

  const existe = (await pool.query('SELECT id FROM usuarios WHERE email = $1', [String(email).toLowerCase()])).rows[0];
  if (existe) return res.status(409).json({ erro: 'e-mail já cadastrado' });

  const hash = bcrypt.hashSync(senha, 10);
  const r = await pool.query(`INSERT INTO usuarios (nome, zap, email, senha, indicado_por, criado_em)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [String(nome).slice(0, 40), String(zap || '').slice(0, 16), String(email).toLowerCase(), hash,
      indicacao ? String(indicacao).toUpperCase().slice(0, 8) : null, Date.now()]);

  const token = crypto.randomBytes(24).toString('hex');
  await pool.query('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES ($1, $2, $3)',
    [token, r.rows[0].id, Date.now()]);
  res.cookie('cb', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 1000 * 60 * 60 * 24 * 60 });
  res.json({ usuario: { nome: nome.split(' ')[0] } });
}));

app.post('/api/entrar', ah(async (req, res) => {
  const { email, senha } = req.body || {};
  const u = (await pool.query('SELECT * FROM usuarios WHERE email = $1', [String(email || '').toLowerCase()])).rows[0];
  if (!u || !bcrypt.compareSync(String(senha || ''), u.senha)) return res.status(401).json({ erro: 'e-mail ou senha' });

  const token = crypto.randomBytes(24).toString('hex');
  await pool.query('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES ($1, $2, $3)',
    [token, u.id, Date.now()]);
  res.cookie('cb', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 1000 * 60 * 60 * 24 * 60 });
  res.json({ usuario: { nome: u.nome.split(' ')[0] } });
}));

app.post('/api/sair', ah(async (req, res) => {
  const t = req.cookies && req.cookies.cb;
  if (t) await pool.query('DELETE FROM sessoes WHERE token = $1', [t]);
  res.clearCookie('cb');
  res.json({ ok: true });
}));

app.get('/api/eu', ah(async (req, res) => {
  const u = await usuarioDoReq(req);
  res.json({ usuario: u ? { nome: u.nome.split(' ')[0], zap: u.zap } : null });
}));

/* ---------- estado ---------- */

app.get('/api', (req, res) => res.json({ ok: true, servico: 'cabo brisa' }));

app.get('/api/estado', ah(async (req, res) => {
  const s = (await pool.query("SELECT valor FROM sistema WHERE chave = 'fora_do_ar'")).rows[0];
  if (s && s.valor === '1') {
    return res.json({ noAr: true, estoque: { maconha: 0, cocaina: 0 }, usuario: null });
  }
  const e = (await pool.query('SELECT maconha, cocaina FROM estoque WHERE id = 1')).rows[0];
  const u = await usuarioDoReq(req);
  res.json({ noAr: false, estoque: { maconha: e.maconha, cocaina: e.cocaina }, usuario: u ? { nome: u.nome.split(' ')[0] } : null });
}));

/* ---------- ranking ---------- */

app.get('/api/ranking', ah(async (req, res) => {
  const inicio = new Date();
  inicio.setDate(1);
  inicio.setHours(0, 0, 0, 0);

  const lista = (await pool.query(`
    SELECT u.nome, SUM(p.maconha + p.cocaina) AS g
    FROM pedidos p JOIN usuarios u ON u.id = p.usuario_id
    WHERE p.status IN ('pix confirmado', 'entregue') AND p.criado_em >= $1
    GROUP BY u.id ORDER BY g DESC LIMIT 10
  `, [inicio.getTime()])).rows;

  if (lista.length < 3) {
    const d = (await pool.query('SELECT nome, g FROM destaques ORDER BY g DESC LIMIT 3')).rows;
    for (const x of d) if (!lista.some(y => y.nome === x.nome)) lista.push(x);
  }
  res.json(lista);
}));

app.post('/api/ranking/destaque', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { nome, g } = req.body || {};
  if (!nome) return res.status(400).json({ erro: 'nome' });
  await pool.query('INSERT INTO destaques (nome, g, criado_em) VALUES ($1, $2, $3)',
    [String(nome).slice(0, 20), Number(g) || 0, Date.now()]);
  res.json({ ok: true });
}));

/* ---------- diário e lotes ---------- */

app.get('/api/diario', ah(async (req, res) => {
  res.json((await pool.query('SELECT texto, quando FROM diario ORDER BY id DESC LIMIT 20')).rows);
}));

app.get('/api/lotes', ah(async (req, res) => {
  res.json((await pool.query('SELECT id, titulo, foto, preco_g FROM lotes ORDER BY id DESC LIMIT 20')).rows);
}));

app.get('/api/lote/:id', ah(async (req, res) => {
  const l = (await pool.query('SELECT * FROM lotes WHERE id = $1', [req.params.id])).rows[0];
  if (!l) return res.status(404).json({ erro: 'não achei' });
  res.json(l);
}));

/* ---------- cupom ---------- */

app.get('/api/cupom/:codigo', ah(async (req, res) => {
  const c = (await pool.query('SELECT * FROM cupons WHERE codigo = $1',
    [String(req.params.codigo).toUpperCase()])).rows[0];
  const valido = !!c && (c.limite === 0 || c.usos < c.limite);
  res.json({ valido });
}));

app.post('/api/cupom/usar', ah(async (req, res) => {
  const { codigo } = req.body || {};
  if (codigo) await pool.query('UPDATE cupons SET usos = usos + 1 WHERE codigo = $1',
    [String(codigo).toUpperCase()]);
  res.json({ ok: true });
}));

/* ---------- pedido ---------- */

app.post('/api/pedido', ah(async (req, res) => {
  const b = req.body || {};
  const maconha = Number(b.maconha) || 0;
  const mdma = Number(b.cocaina) || 0;

  const cli = await pool.connect();
  try {
    await cli.query('BEGIN');

    const e = (await cli.query('SELECT maconha, cocaina FROM estoque WHERE id = 1 FOR UPDATE')).rows[0];
    if (maconha > e.maconha || mdma > e.cocaina) {
      await cli.query('ROLLBACK');
      return res.status(409).json({ maconha: e.maconha, cocaina: e.cocaina });
    }

    const u = await usuarioDoReq(req);
    const codigo = codigoPedido();
    const senha = senhaPedido();

    const nomeCli = ((u && u.nome) || String(b.nome || '')).slice(0, 40) || null;
    const zapCli = ((u && u.zap) || String(b.zap || '')).slice(0, 16) || null;
    const itensTxt = Array.isArray(b.itens)
      ? b.itens.slice(0, 12).map(x => String(x).slice(0, 60)).join(NL)
      : null;

    await cli.query(`INSERT INTO pedidos
      (codigo, senha, usuario_id, maconha, cocaina, amostra, endereco, cep, cupom, indicacao, total, status, criado_em, nome, zap, itens)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [codigo, senha, u ? u.id : null, maconha, mdma, b.amostra ? 1 : 0,
        String(b.endereco || '').slice(0, 160), String(b.cep || '').slice(0, 9),
        b.cupom ? String(b.cupom).toUpperCase() : null, b.indicacao ? String(b.indicacao).toUpperCase() : null,
        Number(b.total) || 0, 'aguardando pix', Date.now(), nomeCli, zapCli, itensTxt]);

    await cli.query('UPDATE estoque SET maconha = maconha - $1, cocaina = cocaina - $2 WHERE id = 1',
      [maconha, mdma]);

    await cli.query('COMMIT');

    const soDigitos = String(zapCli || '').replace(/\D/g, '');

    avisarTelegram(
      'PEDIDO NOVO ' + codigo + NL + NL +
      'Cliente: ' + (nomeCli || 'sem nome') + NL +
      'Telefone: ' + (zapCli || 'não informado') + NL +
      (soDigitos.length >= 10 ? 'Falar: https://wa.me/55' + soDigitos + NL : '') +
      '---' + NL +
      (itensTxt || '—') + NL +
      '---' + NL +
      'Total: R$ ' + (Number(b.total) || 0).toFixed(2) + NL +
      'Pagamento: Pix (comprovante no WhatsApp)' + NL +
      'CEP: ' + (b.cep || '—') + NL +
      'Endereço: ' + (b.endereco || '—') + NL +
      (b.amostra ? 'Com amostra grátis' + NL : '') +
      (b.indicacao ? 'Indicado por: ' + b.indicacao + NL : '') +
      NL + 'Abrir: https://cabostore.de/admin.html'
    );

    res.json({ codigo, senha });
  } catch (e) {
    await cli.query('ROLLBACK');
    throw e;
  } finally {
    cli.release();
  }
}));

app.get('/api/pedido/:codigo', ah(async (req, res) => {
  const p = (await pool.query('SELECT * FROM pedidos WHERE codigo = $1',
    [String(req.params.codigo).toUpperCase()])).rows[0];
  if (!p) return res.status(404).json({ erro: 'não achei' });

  const u = await usuarioDoReq(req);
  const dono = u && p.usuario_id === u.id;
  if (!dono && req.query.s !== p.senha) return res.status(403).json({ erro: 'sem acesso' });

  res.json({
    codigo: p.codigo, status: p.status, total: p.total, endereco: p.endereco,
    maconha: p.maconha, cocaina: p.cocaina, amostra: !!p.amostra, criado_em: p.criado_em
  });
}));

/* ---------- avaliações ---------- */

app.get('/api/avaliacoes', ah(async (req, res) => {
  res.json((await pool.query('SELECT nome, nota, texto, verificado FROM avaliacoes ORDER BY id DESC LIMIT 20')).rows);
}));

app.post('/api/avaliacoes', ah(async (req, res) => {
  const { nota, texto, pedido } = req.body || {};
  if (!nota || !texto) return res.status(400).json({ erro: 'dados' });

  const u = await usuarioDoReq(req);
  const p = pedido
    ? (await pool.query('SELECT status FROM pedidos WHERE codigo = $1', [String(pedido).toUpperCase()])).rows[0]
    : null;
  const verificado = !!(p && (p.status === 'entregue' || p.status === 'pix confirmado'));

  await pool.query(`INSERT INTO avaliacoes (usuario_id, nome, nota, texto, pedido, verificado, criado_em)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [u ? u.id : null, u ? u.nome.split(' ')[0] : null, Number(nota), String(texto).slice(0, 240),
      pedido ? String(pedido).toUpperCase() : null, verificado ? 1 : 0, Date.now()]);

  res.json({ ok: true, verificado });
}));

/* ---------- chat ---------- */

app.post('/api/chat/abrir', ah(async (req, res) => {
  const u = await usuarioDoReq(req);
  if (u) {
    const aberta = (await pool.query('SELECT id FROM conversas WHERE usuario_id = $1 ORDER BY id DESC LIMIT 1',
      [u.id])).rows[0];
    if (aberta) return res.json({ id: aberta.id });
  }
  const r = await pool.query('INSERT INTO conversas (usuario_id, aberta_em) VALUES ($1, $2) RETURNING id',
    [u ? u.id : null, Date.now()]);
  res.json({ id: r.rows[0].id });
}));

app.get('/api/chat/:id', ah(async (req, res) => {
  res.json((await pool.query('SELECT de, texto, criado_em FROM mensagens WHERE conversa_id = $1 AND id > $2 ORDER BY id',
    [req.params.id, Number(req.query.desde) || 0])).rows);
}));

app.post('/api/chat/:id', ah(async (req, res) => {
  const { texto, de } = req.body || {};
  if (!texto) return res.status(400).json({ erro: 'vazio' });

  const r = await pool.query('INSERT INTO mensagens (conversa_id, de, texto, criado_em) VALUES ($1,$2,$3,$4) RETURNING id',
    [req.params.id, de === 'loja' ? 'loja' : 'cliente', String(texto).slice(0, 500), Date.now()]);

  if (de !== 'loja') {
    const u = await usuarioDoReq(req);
    avisarTelegram('CHAT NOVO — conversa ' + req.params.id + NL +
      (u ? u.nome + ' (' + u.zap + ')' : 'visitante sem conta') + NL + '---' + NL +
      String(texto).slice(0, 300) + NL + '---' + NL + 'Responder: https://cabostore.de/admin.html');
  }
  res.json({ id: r.rows[0].id });
}));

app.get('/api/chat', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  res.json((await pool.query(`SELECT c.id, c.aberta_em,
    (SELECT texto FROM mensagens WHERE conversa_id = c.id ORDER BY id DESC LIMIT 1) AS ultima
    FROM conversas c ORDER BY c.id DESC LIMIT 50`)).rows);
}));

/* ---------- admin ---------- */

app.get('/api/admin/pedidos', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  res.json((await pool.query('SELECT codigo, nome, zap, endereco, total, status, criado_em FROM pedidos ORDER BY id DESC LIMIT 60')).rows);
}));

app.post('/api/admin/status', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;

  const { codigo, status } = req.body || {};
  if (!codigo || STATUS_VALIDOS.indexOf(status) < 0) {
    return res.status(400).json({ erro: 'dados inválidos' });
  }

  const r = await pool.query('UPDATE pedidos SET status = $1 WHERE codigo = $2',
    [status, String(codigo).toUpperCase()]);

  if (!r.rowCount) return res.status(404).json({ erro: 'pedido não existe' });
  res.json({ ok: true });
}));

app.post('/api/admin/cancelar', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;

  const cli = await pool.connect();
  try {
    await cli.query('BEGIN');

    const p = (await cli.query('SELECT * FROM pedidos WHERE codigo = $1 FOR UPDATE',
      [String(req.body.codigo || '').toUpperCase()])).rows[0];
    if (!p) { await cli.query('ROLLBACK'); return res.status(404).json({ erro: 'não achei' }); }
    if (p.status === 'cancelado') { await cli.query('ROLLBACK'); return res.json({ ok: true }); }

    await cli.query("UPDATE pedidos SET status = 'cancelado' WHERE id = $1", [p.id]);
    if (p.status === 'aguardando pix') {
      await cli.query('UPDATE estoque SET maconha = maconha + $1, cocaina = cocaina + $2 WHERE id = 1',
        [p.maconha || 0, p.cocaina || 0]);
    }

    await cli.query('COMMIT');
    avisarTelegram('PEDIDO CANCELADO ' + p.codigo);
    res.json({ ok: true });
  } catch (e) {
    await cli.query('ROLLBACK');
    throw e;
  } finally {
    cli.release();
  }
}));

app.post('/api/admin/estoque', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { maconha, cocaina } = req.body || {};
  await pool.query('UPDATE estoque SET maconha = $1, cocaina = $2 WHERE id = 1',
    [Number(maconha) || 0, Number(cocaina) || 0]);
  res.json({ ok: true });
}));

app.post('/api/admin/diario', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { texto, quando } = req.body || {};
  if (!texto) return res.status(400).json({ erro: 'texto' });
  await pool.query('INSERT INTO diario (texto, quando, criado_em) VALUES ($1, $2, $3)',
    [String(texto).slice(0, 200), String(quando || 'hoje').slice(0, 20), Date.now()]);
  res.json({ ok: true });
}));

app.post('/api/admin/cupom', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { codigo, limite } = req.body || {};
  if (!codigo) return res.status(400).json({ erro: 'codigo' });
  await pool.query(`INSERT INTO cupons (codigo, usos, limite) VALUES ($1, 0, $2)
    ON CONFLICT (codigo) DO UPDATE SET limite = EXCLUDED.limite`,
    [String(codigo).toUpperCase(), Number(limite) || 0]);
  res.json({ ok: true });
}));

/* ---------- autodestruição ---------- */

app.get('/api/admin/backup', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const dados = {};
  for (const t of TABELAS) dados[t] = (await pool.query('SELECT * FROM ' + t)).rows;
  res.setHeader('Content-Disposition', 'attachment; filename="cabo-backup.json"');
  res.json({ quando: new Date().toISOString(), dados });
}));

app.post('/api/admin/autodestruir', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  if ((req.body || {}).frase !== 'APAGAR TUDO') return res.status(400).json({ erro: 'frase' });

  await pool.query('TRUNCATE ' + TABELAS.join(', ') + ' RESTART IDENTITY');
  await pool.query(`INSERT INTO sistema (chave, valor) VALUES ('fora_do_ar', '1')
    ON CONFLICT (chave) DO UPDATE SET valor = '1'`);
  await pool.query(`INSERT INTO sistema (chave, valor) VALUES ('destruido_em', $1)
    ON CONFLICT (chave) DO UPDATE SET valor = $1`, [String(Date.now())]);
  await pool.query('INSERT INTO estoque (id, maconha, cocaina) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING');

  avisarTelegram('SITE AUTODESTRUÍDO — todos os dados foram apagados.');
  res.json({ ok: true });
}));

app.post('/api/admin/restaurar', ah(async (req, res) => {
  if (!exigirAdmin(req, res)) return;
  await pool.query("UPDATE sistema SET valor = '0' WHERE chave = 'fora_do_ar'");
  avisarTelegram('Site religado.');
  res.json({ ok: true });
}));

app.use((req, res) => res.status(404).send('Não encontrado'));

iniciarBanco()
  .then(() => app.listen(PORT, () => console.log('no ar na porta ' + PORT)))
  .catch(e => { console.error('falha ao iniciar banco', e); process.exit(1); });