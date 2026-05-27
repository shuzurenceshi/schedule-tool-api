const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const JSON_HEADERS = { ...CORS_HEADERS, 'Content-Type': 'application/json' };

async function initDb(env) {
  const db = env.DB;
  try {
    await db.exec(`CREATE TABLE IF NOT EXISTS schedule_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'psych',
      created_at INTEGER DEFAULT (unixepoch()), updated_at INTEGER DEFAULT (unixepoch())
    )`);
    await db.exec(`CREATE TABLE IF NOT EXISTS schedule_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, weekday INTEGER NOT NULL,
      time_start TEXT NOT NULL, time_end TEXT NOT NULL, created_at INTEGER DEFAULT (unixepoch()),
      FOREIGN KEY (group_id) REFERENCES schedule_groups(id) ON DELETE CASCADE
    )`);
  } catch (e) { console.error('Init DB error:', e); }
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace('/api', '');

  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (!path.startsWith('/')) path = '/' + path;

  try {
    await initDb(env);
    const db = env.DB;

    // GET /groups
    if (path === '/groups' && request.method === 'GET') {
      const r = await db.prepare(`SELECT g.*, (SELECT COUNT(*) FROM schedule_items WHERE group_id=g.id) as item_count FROM schedule_groups g ORDER BY g.id`).all();
      return new Response(JSON.stringify({ success: true, data: r.results }), { headers: JSON_HEADERS });
    }

    // POST /groups
    if (path === '/groups' && request.method === 'POST') {
      const body = await request.json();
      const r = await db.prepare('INSERT INTO schedule_groups (name, type) VALUES (?, ?)').bind(body.name, body.type || 'psych').run();
      const gid = r.meta.last_row_id;
      if (body.items?.length) for (const it of body.items) await db.prepare('INSERT INTO schedule_items (group_id, weekday, time_start, time_end) VALUES (?, ?, ?, ?)').bind(gid, it.weekday, it.timeStart, it.timeEnd).run();
      return new Response(JSON.stringify({ success: true, id: gid }), { status: 201, headers: JSON_HEADERS });
    }

    // GET /groups/:id
    if (path.match(/^\/groups\/(\d+)$/) && request.method === 'GET') {
      const id = path.match(/^\/groups\/(\d+)$/)[1];
      const g = await db.prepare('SELECT * FROM schedule_groups WHERE id=?').bind(id).first();
      if (!g) return new Response(JSON.stringify({ success: false, error: 'Not found' }), { status: 404, headers: JSON_HEADERS });
      const items = await db.prepare('SELECT * FROM schedule_items WHERE group_id=? ORDER BY weekday').all(id);
      return new Response(JSON.stringify({ success: true, data: { ...g, items: items.results } }), { headers: JSON_HEADERS });
    }

    // PUT /groups/:id
    if (path.match(/^\/groups\/(\d+)$/) && request.method === 'PUT') {
      const id = path.match(/^\/groups\/(\d+)$/)[1];
      const body = await request.json();
      await db.prepare('UPDATE schedule_groups SET name=?, type=?, updated_at=(unixepoch()) WHERE id=?').bind(body.name, body.type, id).run();
      if (body.items) {
        await db.prepare('DELETE FROM schedule_items WHERE group_id=?').bind(id).run();
        for (const it of body.items) await db.prepare('INSERT INTO schedule_items (group_id, weekday, time_start, time_end) VALUES (?, ?, ?, ?)').bind(id, it.weekday, it.timeStart, it.timeEnd).run();
      }
      return new Response(JSON.stringify({ success: true }), { headers: JSON_HEADERS });
    }

    // DELETE /groups/:id
    if (path.match(/^\/groups\/(\d+)$/) && request.method === 'DELETE') {
      const id = path.match(/^\/groups\/(\d+)$/)[1];
      await db.prepare('DELETE FROM schedule_items WHERE group_id=?').bind(id).run();
      await db.prepare('DELETE FROM schedule_groups WHERE id=?').bind(id).run();
      return new Response(JSON.stringify({ success: true }), { headers: JSON_HEADERS });
    }

    // GET /schedule?date=YYYY-MM-DD
    if (path === '/schedule' && request.method === 'GET') {
      const dateStr = url.searchParams.get('date');
      if (!dateStr) return new Response(JSON.stringify({ success: false, error: 'date required' }), { status: 400, headers: JSON_HEADERS });
      const date = new Date(dateStr);
      const wd = date.getDay() === 0 ? 7 : date.getDay();
      const items = await db.prepare(`SELECT si.*, sg.name as group_name, sg.type as group_type FROM schedule_items si JOIN schedule_groups sg ON si.group_id=sg.id WHERE si.weekday=?`).bind(wd).all();
      return new Response(JSON.stringify({ success: true, date: dateStr, weekday: wd, items: items.results }), { headers: JSON_HEADERS });
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: JSON_HEADERS });
  } catch (error) {
    return new Response(JSON.stringify({ success: false, error: error.message }), { status: 500, headers: JSON_HEADERS });
  }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  }
};