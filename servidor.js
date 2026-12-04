/* ===== Cabo Brisa — servidor v10 ===== */

const express = require('express');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const cookie = require('cookie-parser');
const crypto = require('crypto');
const path = require('path');

const app = express();
const CAMINHO_DB = process.env.DB_PATH || path.join(__dirname, 'cabo.db');
const db = new Database(CAMINHO_DB);
const NL = String.fromCharCode(10);

const ADMIN = process.env.ADMIN || '';
const PORT = process.env.PORT || 3000;

const PERMITIDAS = [
  'https://cabostore.de',
  'https://www.cabostore.de',
  'https://api.cabostore.de'
];

app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use(cookie());

app.use((req, res, next) => {
  const origem = req.headers.origin;
  if (origem && PERMITIDAS.indexOf(origem) >= 0) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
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

db.exec(`
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, zap TEXT, email TEXT UNIQUE NOT NULL,
  senha TEXT NOT NULL, indicado_por TEXT, criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL, criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY, codigo TEXT NOT NULL, senha TEXT NOT NULL,
  usuario_id INTEGER, maconha REAL DEFAULT 0, cocaina REAL DEFAULT 0,
  amostra INTEGER DEFAULT 0, endereco TEXT, cep TEXT, cupom TEXT,
  indicacao TEXT, total REAL DEFAULT 0, status TEXT NOT NULL, criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS avaliacoes (
  id INTEGER PRIMARY KEY, usuario_id INTEGER, nome TEXT, nota INTEGER NOT NULL,
  texto TEXT, pedido TEXT, verificado INTEGER DEFAULT 0, criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS conversas (
  id INTEGER PRIMARY KEY, usuario_id INTEGER, aberta_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mensagens (
  id INTEGER PRIMARY KEY, conversa_id INTEGER NOT NULL, de TEXT NOT NULL,
  texto TEXT NOT NULL, criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS estoque (
  id INTEGER PRIMARY KEY, maconha REAL NOT NULL, cocaina REAL NOT NULL);
CREATE TABLE IF NOT EXISTS cupons (
  codigo TEXT PRIMARY KEY, usos INTEGER DEFAULT 0, limite INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS diario (
  id INTEGER PRIMARY KEY, texto TEXT NOT NULL, quando TEXT, criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lotes (
  id INTEGER PRIMARY KEY, titulo TEXT, foto TEXT, texto TEXT, preco_g REAL,
  criado_em INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS destaques (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, g INTEGER DEFAULT 0, criado_em INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_pedidos_codigo ON pedidos (codigo);
CREATE INDEX IF NOT EXISTS ix_mensagens_conversa ON mensagens (conversa_id);
`);

if (!db.prepare('SELECT id FROM estoque WHERE id = 1').get()) {
  db.prepare('INSERT INTO estoque (id, maconha, cocaina) VALUES (1, 1000, 200)').run();
}
if (!db.prepare('SELECT id FROM diario LIMIT 1').get()) {
  const agora = Date.now();
  db.prepare('INSERT INTO diario (texto, quando, criado_em) VALUES (?, ?, ?)')
    .run('Lote novo entrou, prensado a R$ 5 o grama.', 'hoje', agora);
  db.prepare('INSERT INTO diario (texto, quando, criado_em) VALUES (?, ?, ?)')
    .run('Primeira compra agora tem 1 g de amostra grátis.', 'esta semana', agora);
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

function usuarioDoReq(req) {
  const t = req.cookies && req.cookies.cb;
  if (!t) return null;
  const s = db.prepare('SELECT usuario_id FROM sessoes WHERE token = ?').get(t);
  if (!s) return null;
  return db.prepare('SELECT id, nome, zap, email, indicado_por FROM usuarios WHERE id = ?').get(s.usuario_id) || null;
}

function exigirAdmin(req, res) {
  if (!ADMIN || req.query.admin !== ADMIN) { res.status(403).json({ erro: 'sem acesso' }); return false; }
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

app.post('/api/cadastro', (req, res) => {
  const { nome, zap, email, senha, indicacao } = req.body || {};
  if (!nome || !email || !senha || senha.length < 6) return res.status(400).json({ erro: 'dados' });

  const existe = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(String(email).toLowerCase());
  if (existe) return res.status(409).json({ erro: 'e-mail já cadastrado' });

  const hash = bcrypt.hashSync(senha, 10);
  const r = db.prepare('INSERT INTO usuarios (nome, zap, email, senha, indicado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
    .run(String(nome).slice(0, 40), String(zap || '').slice(0, 16), String(email).toLowerCase(), hash,
      indicacao ? String(indicacao).toUpperCase().slice(0, 8) : null, Date.now());

  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES (?, ?, ?)').run(token, r.lastInsertRowid, Date.now());
  res.cookie('cb', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 1000 * 60 * 60 * 24 * 60 });
  res.json({ usuario: { nome: nome.split(' ')[0] } });
});

app.post('/api/entrar', (req, res) => {
  const { email, senha } = req.body || {};
  const u = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(String(email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(String(senha || ''), u.senha)) return res.status(401).json({ erro: 'e-mail ou senha' });

  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES (?, ?, ?)').run(token, u.id, Date.now());
  res.cookie('cb', token, { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 1000 * 60 * 60 * 24 * 60 });
  res.json({ usuario: { nome: u.nome.split(' ')[0] } });
});

app.post('/api/sair', (req, res) => {
  const t = req.cookies && req.cookies.cb;
  if (t) db.prepare('DELETE FROM sessoes WHERE token = ?').run(t);
  res.clearCookie('cb');
  res.json({ ok: true });
});

app.get('/api/eu', (req, res) => {
  const u = usuarioDoReq(req);
  res.json({ usuario: u ? { nome: u.nome.split(' ')[0], zap: u.zap } : null });
});

/* ---------- estado ---------- */

app.get('/api', (req, res) => res.json({ ok: true, servico: 'cabo brisa' }));

app.get('/api/estado', (req, res) => {
  const e = db.prepare('SELECT maconha, cocaina FROM estoque WHERE id = 1').get();
  const u = usuarioDoReq(req);
  res.json({ estoque: { maconha: e.maconha, cocaina: e.cocaina }, usuario: u ? { nome: u.nome.split(' ')[0] } : null });
});

/* ---------- ranking ---------- */

app.get('/api/ranking', (req, res) => {
  const inicio = new Date();
  inicio.setDate(1);
  inicio.setHours(0, 0, 0, 0);

  const lista = db.prepare(`
    SELECT u.nome, SUM(p.maconha + p.cocaina) AS g
    FROM pedidos p JOIN usuarios u ON u.id = p.usuario_id
    WHERE p.status IN ('pix confirmado', 'entregue') AND p.criado_em >= ?
    GROUP BY u.id ORDER BY g DESC LIMIT 10
  `).all(inicio.getTime());

  if (lista.length < 3) {
    const d = db.prepare('SELECT nome, g FROM destaques ORDER BY g DESC LIMIT 3').all();
    for (const x of d) if (!lista.some(y => y.nome === x.nome)) lista.push(x);
  }
  res.json(lista);
});

app.post('/api/ranking/destaque', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { nome, g } = req.body || {};
  if (!nome) return res.status(400).json({ erro: 'nome' });
  db.prepare('INSERT INTO destaques (nome, g, criado_em) VALUES (?, ?, ?)')
    .run(String(nome).slice(0, 20), Number(g) || 0, Date.now());
  res.json({ ok: true });
});

/* ---------- diário e lotes ---------- */

app.get('/api/diario', (req, res) => {
  res.json(db.prepare('SELECT texto, quando FROM diario ORDER BY id DESC LIMIT 20').all());
});

app.get('/api/lotes', (req, res) => {
  res.json(db.prepare('SELECT id, titulo, foto, preco_g FROM lotes ORDER BY id DESC LIMIT 20').all());
});

app.get('/api/lote/:id', (req, res) => {
  const l = db.prepare('SELECT * FROM lotes WHERE id = ?').get(req.params.id);
  if (!l) return res.status(404).json({ erro: 'não achei' });
  res.json(l);
});

/* ---------- cupom ---------- */

app.get('/api/cupom/:codigo', (req, res) => {
  const c = db.prepare('SELECT * FROM cupons WHERE codigo = ?').get(String(req.params.codigo).toUpperCase());
  const valido = !!c && (c.limite === 0 || c.usos < c.limite);
  res.json({ valido });
});

app.post('/api/cupom/usar', (req, res) => {
  const { codigo } = req.body || {};
  if (codigo) db.prepare('UPDATE cupons SET usos = usos + 1 WHERE codigo = ?').run(String(codigo).toUpperCase());
  res.json({ ok: true });
});

/* ---------- pedido ---------- */

app.post('/api/pedido', (req, res) => {
  const b = req.body || {};
  const maconha = Number(b.maconha) || 0;
  const cocaina = Number(b.cocaina) || 0;
  const e = db.prepare('SELECT maconha, cocaina FROM estoque WHERE id = 1').get();

  if (maconha > e.maconha || cocaina > e.cocaina) {
    return res.status(409).json({ maconha: e.maconha, cocaina: e.cocaina });
  }

  const u = usuarioDoReq(req);
  const codigo = codigoPedido();
  const senha = senhaPedido();

  db.prepare(`INSERT INTO pedidos
    (codigo, senha, usuario_id, maconha, cocaina, amostra, endereco, cep, cupom, indicacao, total, status, criado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(codigo, senha, u ? u.id : null, maconha, cocaina, b.amostra ? 1 : 0,
      String(b.endereco || '').slice(0, 160), String(b.cep || '').slice(0, 9),
      b.cupom ? String(b.cupom).toUpperCase() : null, b.indicacao ? String(b.indicacao).toUpperCase() : null,
      Number(b.total) || 0, 'aguardando pix', Date.now());

  db.prepare('UPDATE estoque SET maconha = maconha - ?, cocaina = cocaina - ? WHERE id = 1').run(maconha, cocaina);

  avisarTelegram('PEDIDO NOVO ' + codigo + NL +
    'Total: R$ ' + (Number(b.total) || 0).toFixed(2) + NL +
    'Endereço: ' + (b.endereco || '') + NL +
    (b.amostra ? 'Com amostra grátis' : '') + NL +
    'Abrir: https://cabostore.de/admin.html');

  res.json({ codigo, senha });
});

app.get('/api/pedido/:codigo', (req, res) => {
  const p = db.prepare('SELECT * FROM pedidos WHERE codigo = ?').get(String(req.params.codigo).toUpperCase());
  if (!p) return res.status(404).json({ erro: 'não achei' });

  const u = usuarioDoReq(req);
  const dono = u && p.usuario_id === u.id;
  if (!dono && req.query.s !== p.senha) return res.status(403).json({ erro: 'sem acesso' });

  res.json({
    codigo: p.codigo, status: p.status, total: p.total, endereco: p.endereco,
    maconha: p.maconha, cocaina: p.cocaina, amostra: !!p.amostra, criado_em: p.criado_em
  });
});

/* ---------- avaliações ---------- */

app.get('/api/avaliacoes', (req, res) => {
  res.json(db.prepare('SELECT nome, nota, texto, verificado FROM avaliacoes ORDER BY id DESC LIMIT 20').all());
});

app.post('/api/avaliacoes', (req, res) => {
  const { nota, texto, pedido } = req.body || {};
  if (!nota || !texto) return res.status(400).json({ erro: 'dados' });

  const u = usuarioDoReq(req);
  const p = pedido ? db.prepare('SELECT * FROM pedidos WHERE codigo = ?').get(String(pedido).toUpperCase()) : null;
  const verificado = !!(p && (p.status === 'entregue' || p.status === 'pix confirmado'));

  db.prepare('INSERT INTO avaliacoes (usuario_id, nome, nota, texto, pedido, verificado, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(u ? u.id : null, u ? u.nome.split(' ')[0] : null, Number(nota), String(texto).slice(0, 240),
      pedido ? String(pedido).toUpperCase() : null, verificado ? 1 : 0, Date.now());

  res.json({ ok: true, verificado });
});

/* ---------- chat ---------- */

app.post('/api/chat/abrir', (req, res) => {
  const u = usuarioDoReq(req);
  if (u) {
    const aberta = db.prepare('SELECT id FROM conversas WHERE usuario_id = ? ORDER BY id DESC LIMIT 1').get(u.id);
    if (aberta) return res.json({ id: aberta.id });
  }
  const r = db.prepare('INSERT INTO conversas (usuario_id, aberta_em) VALUES (?, ?)').run(u ? u.id : null, Date.now());
  res.json({ id: r.lastInsertRowid });
});

app.get('/api/chat/:id', (req, res) => {
  res.json(db.prepare('SELECT de, texto, criado_em FROM mensagens WHERE conversa_id = ? AND id > ? ORDER BY id')
    .all(req.params.id, Number(req.query.desde) || 0));
});

app.post('/api/chat/:id', (req, res) => {
  const { texto, de } = req.body || {};
  if (!texto) return res.status(400).json({ erro: 'vazio' });

  const r = db.prepare('INSERT INTO mensagens (conversa_id, de, texto, criado_em) VALUES (?, ?, ?, ?)')
    .run(req.params.id, de === 'loja' ? 'loja' : 'cliente', String(texto).slice(0, 500), Date.now());

  if (de !== 'loja') {
    const u = usuarioDoReq(req);
    avisarTelegram('CHAT NOVO — conversa ' + req.params.id + NL +
      (u ? u.nome + ' (' + u.zap + ')' : 'visitante sem conta') + NL + '---' + NL +
      String(texto).slice(0, 300) + NL + '---' + NL + 'Responder: https://cabostore.de/admin.html');
  }
  res.json({ id: r.lastInsertRowid });
});

app.get('/api/chat', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  res.json(db.prepare(`SELECT c.id, c.aberta_em,
    (SELECT texto FROM mensagens WHERE conversa_id = c.id ORDER BY id DESC LIMIT 1) AS ultima
    FROM conversas c ORDER BY c.id DESC LIMIT 50`).all());
});

/* ---------- admin ---------- */

app.get('/api/admin/pedidos', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  res.json(db.prepare('SELECT codigo, endereco, total, status, criado_em FROM pedidos ORDER BY id DESC LIMIT 60').all());
});

app.post('/api/admin/status', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { codigo, status } = req.body || {};
  const validos = ['aguardando pix', 'pix confirmado', 'entregue', 'cancelado'];
  if (validos.indexOf(status) < 0) return res.status(400).json({ erro: 'status' });

  db.prepare('UPDATE pedidos SET status = ? WHERE codigo = ?').run(status, String(codigo || '').toUpperCase());
  res.json({ ok: true });
});

app.post('/api/admin/cancelar', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const p = db.prepare('SELECT * FROM pedidos WHERE codigo = ?').get(String(req.body.codigo || '').toUpperCase());
  if (!p) return res.status(404).json({ erro: 'não achei' });
  if (p.status === 'cancelado') return res.json({ ok: true });

  db.prepare("UPDATE pedidos SET status = 'cancelado' WHERE id = ?").run(p.id);
  if (p.status === 'aguardando pix') {
    db.prepare('UPDATE estoque SET maconha = maconha + ?, cocaina = cocaina + ? WHERE id = 1')
      .run(p.maconha || 0, p.cocaina || 0);
  }
  avisarTelegram('PEDIDO CANCELADO ' + p.codigo);
  res.json({ ok: true });
});

app.post('/api/admin/estoque', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { maconha, cocaina } = req.body || {};
  db.prepare('UPDATE estoque SET maconha = ?, cocaina = ? WHERE id = 1')
    .run(Number(maconha) || 0, Number(cocaina) || 0);
  res.json({ ok: true });
});

app.post('/api/admin/diario', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { texto, quando } = req.body || {};
  if (!texto) return res.status(400).json({ erro: 'texto' });
  db.prepare('INSERT INTO diario (texto, quando, criado_em) VALUES (?, ?, ?)')
    .run(String(texto).slice(0, 200), String(quando || 'hoje').slice(0, 20), Date.now());
  res.json({ ok: true });
});

app.post('/api/admin/cupom', (req, res) => {
  if (!exigirAdmin(req, res)) return;
  const { codigo, limite } = req.body || {};
  if (!codigo) return res.status(400).json({ erro: 'codigo' });
  db.prepare('INSERT OR REPLACE INTO cupons (codigo, usos, limite) VALUES (?, 0, ?)')
    .run(String(codigo).toUpperCase(), Number(limite) || 0);
  res.json({ ok: true });
});

app.use((req, res) => res.status(404).send('Não encontrado'));

app.listen(PORT, () => console.log('no ar na porta ' + PORT));
