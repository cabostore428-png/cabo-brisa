/* ===== Cabo Brisa — servidor Express (Render) ===== */

const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const Database = require('better-sqlite3');

const app = express();
const PORTA = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'dados.db');
const PRODUCAO = process.env.NODE_ENV === 'production';
const COOKIE = 'cb_sessao';
const DIAS_SESSAO = 30;
const CUPOM_VALOR = 5;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());

/* ---------- cabeçalhos ---------- */

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self' 'unsafe-inline'; media-src 'self'; connect-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (PRODUCAO) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

/* ---------- banco ---------- */

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  senha TEXT NOT NULL,
  nome TEXT NOT NULL,
  zap TEXT,
  papel TEXT NOT NULL DEFAULT 'user',
  criado INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sesso

/* ---------- estado, ranking, diário, avaliações ---------- */

app.get('/api/diagnostico', (req, res) => {
  res.json({ ok: true, banco: DB_PATH, agora: new Date().toISOString() });
});

app.get('/api/estado', (req, res) => {
  const e = db.prepare('SELECT maconha, cocaina FROM estoque WHERE id = 1').get();
  const u = usuarioDaReq(req);
  res.json({
    estoque: { maconha: e.maconha, cocaina: e.cocaina },
    usuario: u ? { nome: u.nome, papel: u.papel } : null
  });
});

app.get('/api/ranking', (req, res) => {
  const lista = db.prepare(`
    SELECT COALESCE(u.nome, 'Cliente') AS nome, SUM(p.maconha + p.cocaina) AS g
    FROM pedidos p LEFT JOIN usuarios u ON u.id = p.usuario_id
    WHERE p.criado > ?
    GROUP BY p.usuario_id ORDER BY g DESC LIMIT 10
  `).all(agora() - 30 * 86400000);
  res.json(lista);
});

app.get('/api/diario', (req, res) => {
  const lista = db.prepare('SELECT texto, criado FROM diario ORDER BY id DESC LIMIT 20').all();
  res.json(lista.map(l => ({
    texto: l.texto,
    quando: new Date(l.criado).toLocaleDateString('pt-BR')
  })));
});

app.get('/api/avaliacoes', (req, res) => {
  const lista = db.prepare('SELECT nome, texto, verificado FROM avaliacoes ORDER BY id DESC LIMIT 30').all();
  res.json(lista.map(a => ({ nome: a.nome, texto: a.texto, verificado: !!a.verificado })));
});

app.post('/api/avaliacoes', limite, (req, res) => {
  const nota = Math.min(5, Math.max(1, Number(req.body.nota) || 5));
  const texto = limpar(req.body.texto, 240);
  const pedido = limpar(req.body.pedido, 8).toUpperCase();
  if (texto.length < 3) return res.status(400).json({ erro: 'Comentário curto.' });

  const u = usuarioDaReq(req);
  const verificado = pedido
    ? !!db.prepare('SELECT 1 FROM pedidos WHERE codigo = ?').get(pedido)
    : false;

  db.prepare('INSERT INTO avaliacoes (nome, nota, texto, pedido, verificado, criado) VALUES (?, ?, ?, ?, ?, ?)')
    .run(u ? u.nome.split(' ')[0] : 'Cliente', nota, texto, pedido, verificado ? 1 : 0, agora());

  res.json({ ok: true });
});

/* ---------- cupom ---------- */

app.get('/api/cupom/:codigo', (req, res) => {
  const codigo = limpar(req.params.codigo, 14).toUpperCase();
  const c = db.prepare('SELECT usado FROM cupons WHERE codigo = ?').get(codigo);
  res.json({ valido: !!c && !c.usado });
});

app.post('/api/cupom/usar', (req, res) => {
  const codigo = limpar(req.body.codigo, 14).toUpperCase();
  const r = db.prepare('UPDATE cupons SET usado = 1 WHERE codigo = ? AND usado = 0').run(codigo);
  res.json({ ok: r.changes > 0 });
});

/* ---------- pedido ---------- */

app.post('/api/pedido', limite, (req, res) => {
  const maconha = numero(req.body.maconha);
  const cocaina = numero(req.body.cocaina);
  const amostra = req.body.amostra ? 1 : 0;
  const endereco = limpar(req.body.endereco, 220);
  const cep = limpar(req.body.cep, 9);
  const total = numero(req.body.total);

  if (!endereco) return res.status(400).json({ erro: 'Sem endereço.' });

  const est = db.prepare('SELECT maconha, cocaina FROM estoque WHERE id = 1').get();
  if (maconha > est.maconha || cocaina > est.cocaina) {
    return res.status(409).json({ maconha: est.maconha, cocaina: est.cocaina });
  }

  const codigo = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
  const u = usuarioDaReq(req);

  const transacao = db.transaction(() => {
    db.prepare('UPDATE estoque SET maconha = maconha - ?, cocaina = cocaina - ? WHERE id = 1')
      .run(maconha, cocaina);
    db.prepare(`INSERT INTO pedidos (codigo, usuario_id, maconha, cocaina, amostra, endereco, cep, total, criado)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(codigo, u ? u.id : null, maconha, cocaina, amostra, endereco, cep, total, agora());
  });
  transacao();

  res.json({ ok: true, codigo });
});

/* ---------- conta ---------- */

app.post('/api/cadastro', limite, async (req, res) => {
  const email = limpar(req.body.email, 90).toLowerCase();
  const senha = String(req.body.senha || '');
  const nome = limpar(req.body.nome, 40) || 'Cliente';
  const zap = limpar(req.body.zap, 16);

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ erro: 'E-mail inválido.' });
  if (senha.length < 6) return res.status(400).json({ erro: 'Senha de 6 dígitos no mínimo.' });
  if (db.prepare('SELECT 1 FROM usuarios WHERE email = ?').get(email)) {
    return res.status(409).json({ erro: 'E-mail já cadastrado.' });
  }

  const hash = await bcrypt.hash(senha, 10);
  const r = db.prepare('INSERT INTO usuarios (email, senha, nome, zap, criado) VALUES (?, ?, ?, ?, ?)')
    .run(email, hash, nome, zap, agora());

  criarSessao(res, r.lastInsertRowid);
  res.json({ ok: true, usuario: { nome, papel: 'user' } });
});

app.post('/api/entrar', limite, async (req, res) => {
  const email = limpar(req.body.email, 90).toLowerCase();
  const senha = String(req.body.senha || '');

  const u = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email);
  if (!u) return res.status(401).json({ erro: 'E-mail ou senha errados.' });
  if (!(await bcrypt.compare(senha, u.senha))) return res.status(401).json({ erro: 'E-mail ou senha errados.' });
  if (u.papel === 'blocked') return res.status(403).json({ erro: 'Conta bloqueada.' });

  criarSessao(res, u.id);
  res.json({ ok: true, usuario: { nome: u.nome, papel: u.papel } });
});

app.post('/api/sair', (req, res) => {
  const token = req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessoes WHERE token = ?').run(token);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

/* ---------- chat ---------- */

app.post('/api/chat/abrir', (req, res) => {
  const u = usuarioDaReq(req);

  if (u) {
    const meu = db.prepare('SELECT id FROM chats WHERE usuario_id = ? ORDER BY id DESC').get(u.id);
    if (meu) return res.json({ id: meu.id });
  }
  const r = db.prepare('INSERT INTO chats (usuario_id, criado) VALUES (?, ?)').run(u ? u.id : null, agora());
  res.json({ id: r.lastInsertRowid });
});

app.get('/api/chat/:id', (req, res) => {
  const id = Number(req.params.id) || 0;
  const desde = Number(req.query.desde) || 0;
  const lista = db.prepare('SELECT de, texto FROM mensagens WHERE chat_id = ? ORDER BY id LIMIT 200 OFFSET ?')
    .all(id, desde);
  res.json(lista);
});

app.post('/api/chat/:id', limite, (req, res) => {
  const id = Number(req.params.id) || 0;
  const texto = limpar(req.body.texto, 500);
  if (!texto) return res.status(400).json({ erro: 'Mensagem vazia.' });
  if (!db.prepare('SELECT 1 FROM chats WHERE id = ?').get(id)) return res.status(404).json({ erro: 'Chat não existe.' });

  db.prepare('INSERT INTO mensagens (chat_id, de, texto, criado) VALUES (?, ?, ?, ?)')
    .run(id, 'cliente', texto, agora());
  res.json({ ok: true });
});

/* ---------- painel ---------- */

app.get('/api/painel/resumo', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  const hoje = agora() - 86400000;
  const e = db.prepare('SELECT maconha, cocaina FROM estoque WHERE id = 1').get();
  res.json({
    estoque: e,
    pedidos_hoje: db.prepare('SELECT COUNT(*) AS n FROM pedidos WHERE criado > ?').get(hoje).n,
    faturamento_hoje: db.prepare('SELECT COALESCE(SUM(total),0) AS s FROM pedidos WHERE criado > ?').get(hoje).s,
    usuarios: db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n,
    abertos: db.prepare("SELECT COUNT(*) AS n FROM pedidos WHERE status = 'novo'").get().n
  });
});

app.get('/api/painel/pedidos', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  res.json(db.prepare('SELECT * FROM pedidos ORDER BY id DESC LIMIT 100').all());
});

app.post('/api/painel/pedido/:id', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  const status = limpar(req.body.status, 20);
  const ok = ['novo', 'saindo', 'entregue', 'cancelado'];
  if (!ok.includes(status)) return res.status(400).json({ erro: 'Status inválido.' });
  db.prepare('UPDATE pedidos SET status = ? WHERE id = ?').run(status, Number(req.params.id) || 0);
  res.json({ ok: true });
});

app.post('/api/painel/estoque', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  db.prepare('UPDATE estoque SET maconha = ?, cocaina = ? WHERE id = 1')
    .run(numero(req.body.maconha), numero(req.body.cocaina));
  res.json({ ok: true });
});

app.post('/api/painel/diario', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  const texto = limpar(req.body.texto, 200);
  if (!texto) return res.status(400).json({ erro: 'Texto vazio.' });
  db.prepare('INSERT INTO diario (texto, criado) VALUES (?, ?)').run(texto, agora());
  res.json({ ok: true });
});

app.post('/api/painel/cupom', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  const codigo = limpar(req.body.codigo, 14).toUpperCase() || 'CB' + crypto.randomBytes(2).toString('hex').toUpperCase();
  db.prepare('INSERT OR IGNORE INTO cupons (codigo, valor, criado) VALUES (?, ?, ?)')
    .run(codigo, CUPOM_VALOR, agora());
  res.json({ ok: true, codigo });
});

app.get('/api/painel/cupons', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  res.json(db.prepare('SELECT codigo, usado, criado FROM cupons ORDER BY criado DESC LIMIT 100').all());
});

app.get('/api/painel/chats', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  res.json(db.prepare(`
    SELECT c.id, COALESCE(u.nome, 'Anônimo') AS nome,
      (SELECT texto FROM mensagens m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS ultima
    FROM chats c LEFT JOIN usuarios u ON u.id = c.usuario_id
    ORDER BY c.id DESC LIMIT 50
  `).all());
});

app.post('/api/painel/chat/:id', exigirLogin, exigirPapel('admin', 'owner'), (req, res) => {
  const id = Number(req.params.id) || 0;
  const texto = limpar(req.body.texto, 500);
  if (!texto) return res.status(400).json({ erro: 'Mensagem vazia.' });
  db.prepare('INSERT INTO mensagens (chat_id, de, texto, criado) VALUES (?, ?, ?, ?)')
    .run(id, 'loja', texto, agora());
  res.json({ ok: true });
});

app.get('/api/painel/usuarios', exigirLogin, exigirPapel('owner'), (req, res) => {
  res.json(db.prepare('SELECT id, email, nome, papel, criado FROM usuarios ORDER BY id DESC').all());
});

app.post('/api/painel/usuario/:id', exigirLogin, exigirPapel('owner'), (req, res) => {
  const papel = limpar(req.body.papel, 10);
  if (!['user', 'admin', 'owner', 'blocked'].includes(papel)) return res.status(400).json({ erro: 'Papel inválido.' });
  db.prepare('UPDATE usuarios SET papel = ? WHERE id = ?').run(papel, Number(req.params.id) || 0);
  res.json({ ok: true });
});

/* ---------- 404 e erros ---------- */

app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não existe.' }));

app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'index.html')));

app.use((erro, req, res, next) => {
  console.error(erro);
  res.status(500).json({ erro: 'Erro interno.', detalhe: erro.message });
});

/* ---------- subida ---------- */

const limparSessoes = () => db.prepare('DELETE FROM sessoes WHERE expira < ?').run(agora());
limparSessoes();
setInterval(limparSessoes, 3600000).unref();

const servidor = app.listen(PORTA, () => console.log('Cabo Brisa no ar na porta ' + PORTA));

const desligar = () => {
  console.log('fechando...');
  servidor.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 8000).unref();
};
process.on('SIGTERM', desligar);
process.on('SIGINT', desligar);
