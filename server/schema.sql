CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','user')), state TEXT NOT NULL CHECK(state IN ('active','pending','blocked','archived')),
 created INTEGER NOT NULL, seen INTEGER, prefs TEXT NOT NULL DEFAULT '{}', limits TEXT NOT NULL DEFAULT '{}',
 totp TEXT, recovery TEXT NOT NULL DEFAULT '[]', identity TEXT UNIQUE, last_otp INTEGER);
CREATE TABLE IF NOT EXISTS sessions(
 id TEXT PRIMARY KEY, owner TEXT REFERENCES accounts ON DELETE CASCADE, expires INTEGER NOT NULL,
 device TEXT NOT NULL, created INTEGER NOT NULL, confirmed INTEGER NOT NULL, kind TEXT DEFAULT 'browser', scope TEXT DEFAULT '{}');
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner);
CREATE TABLE IF NOT EXISTS tickets(
 token TEXT PRIMARY KEY, kind TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL, data TEXT DEFAULT '{}');
CREATE TABLE IF NOT EXISTS groups(
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, rights TEXT NOT NULL, parents TEXT NOT NULL DEFAULT '[]',
 priority INTEGER NOT NULL DEFAULT 0, defaults TEXT NOT NULL DEFAULT '{}', limits TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS members(
 owner TEXT REFERENCES accounts ON DELETE CASCADE, gid TEXT REFERENCES groups ON DELETE CASCADE, PRIMARY KEY(owner,gid));
CREATE TABLE IF NOT EXISTS resources(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts, kind TEXT NOT NULL, name TEXT NOT NULL,
 project TEXT REFERENCES resources(id) ON DELETE CASCADE, local INTEGER DEFAULT 0 NOT NULL, meta TEXT NOT NULL DEFAULT '{}',
 rev INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted INTEGER, expires INTEGER);
CREATE INDEX IF NOT EXISTS resource_list ON resources(kind,updated DESC);
CREATE INDEX IF NOT EXISTS resource_owner ON resources(owner,kind);
CREATE INDEX IF NOT EXISTS resource_project ON resources(project,kind);
CREATE TABLE IF NOT EXISTS grants(
 object TEXT NOT NULL REFERENCES resources ON DELETE CASCADE, audience TEXT NOT NULL, target TEXT NOT NULL,
 actions TEXT NOT NULL, expires INTEGER, PRIMARY KEY(object,audience,target));
CREATE INDEX IF NOT EXISTS audience ON grants(audience,target);
CREATE TABLE IF NOT EXISTS vault(id TEXT PRIMARY KEY REFERENCES resources ON DELETE CASCADE, secret TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS versions(
 object TEXT NOT NULL REFERENCES resources ON DELETE CASCADE, rev INTEGER NOT NULL, author TEXT NOT NULL REFERENCES accounts,
 created INTEGER NOT NULL, note TEXT NOT NULL, data BLOB NOT NULL, hash TEXT NOT NULL, anchors TEXT NOT NULL DEFAULT '[]',
 PRIMARY KEY(object,rev));
CREATE INDEX IF NOT EXISTS duplicate ON versions(hash);
CREATE TABLE IF NOT EXISTS edits(
 id TEXT PRIMARY KEY, object TEXT NOT NULL REFERENCES resources ON DELETE CASCADE, owner TEXT REFERENCES accounts,
 base INTEGER NOT NULL, changes TEXT NOT NULL, state TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS drafts(
 owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, slot TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL,
 PRIMARY KEY(owner,slot));
CREATE TABLE IF NOT EXISTS messages(
 id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES resources ON DELETE CASCADE, parent TEXT REFERENCES messages ON DELETE CASCADE,
 role TEXT NOT NULL, owner TEXT NOT NULL REFERENCES accounts, text TEXT NOT NULL, model TEXT,
 created INTEGER NOT NULL, state TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', seq INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS history ON messages(chat,created);
CREATE TABLE IF NOT EXISTS jobs(
 id TEXT PRIMARY KEY REFERENCES messages ON DELETE CASCADE, owner TEXT REFERENCES accounts, session TEXT NOT NULL,
 request TEXT NOT NULL, model TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
 reservation TEXT NOT NULL, dependencies TEXT NOT NULL, UNIQUE(owner,request,model));
CREATE INDEX IF NOT EXISTS running ON jobs(state,owner);
CREATE TABLE IF NOT EXISTS media_jobs(
 id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
 request TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,created INTEGER NOT NULL,
 updated INTEGER NOT NULL,params TEXT NOT NULL,result TEXT,error TEXT,UNIQUE(owner,request));
CREATE INDEX IF NOT EXISTS media_owner ON media_jobs(owner,updated DESC);
CREATE TABLE IF NOT EXISTS usage(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts, model TEXT NOT NULL, at INTEGER NOT NULL,
 counters TEXT NOT NULL, measured INTEGER NOT NULL, duration INTEGER, first INTEGER);
CREATE INDEX IF NOT EXISTS usage_owner ON usage(owner,at);
CREATE TABLE IF NOT EXISTS memories(
 id TEXT PRIMARY KEY, owner TEXT REFERENCES accounts ON DELETE CASCADE, text TEXT NOT NULL,
 source TEXT, topic TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, used INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS tasks(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, title TEXT NOT NULL, schedule TEXT NOT NULL,
 source TEXT, state TEXT NOT NULL, next INTEGER, last INTEGER, rev INTEGER NOT NULL, created INTEGER NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS due ON tasks(state,next);
CREATE TABLE IF NOT EXISTS runs(
 task TEXT NOT NULL REFERENCES tasks ON DELETE CASCADE, due INTEGER NOT NULL, rev INTEGER NOT NULL,
 executed INTEGER NOT NULL, state TEXT NOT NULL, detail TEXT, PRIMARY KEY(task,due));
CREATE TABLE IF NOT EXISTS notifications(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, task TEXT REFERENCES tasks ON DELETE CASCADE,
 text TEXT NOT NULL, created INTEGER NOT NULL, read INTEGER, source TEXT);
CREATE TABLE IF NOT EXISTS approvals(
 id TEXT PRIMARY KEY, owner TEXT REFERENCES accounts ON DELETE CASCADE, object TEXT REFERENCES resources ON DELETE CASCADE,
 rev INTEGER NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, expires INTEGER NOT NULL, result TEXT);
CREATE TABLE IF NOT EXISTS audit(
 n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT, action TEXT NOT NULL, target TEXT, result TEXT, code TEXT);
CREATE TABLE IF NOT EXISTS task_versions(
 task TEXT NOT NULL REFERENCES tasks ON DELETE CASCADE, rev INTEGER NOT NULL,
 changed INTEGER NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(task,rev));
CREATE TABLE IF NOT EXISTS task_channels(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
 session TEXT REFERENCES sessions ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('email','push')),
 identity TEXT NOT NULL, binding TEXT NOT NULL, payload TEXT NOT NULL, challenge TEXT,
 created INTEGER NOT NULL, verified INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
 UNIQUE(kind,identity));
CREATE INDEX IF NOT EXISTS task_channel_owner ON task_channels(owner,kind);
CREATE TABLE IF NOT EXISTS task_outbox(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
 channel TEXT NOT NULL REFERENCES task_channels ON DELETE CASCADE,
 notification TEXT NOT NULL UNIQUE REFERENCES notifications ON DELETE CASCADE,
 task TEXT NOT NULL, due INTEGER NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL,
 updated INTEGER NOT NULL, proof TEXT, reason TEXT, FOREIGN KEY(task,due) REFERENCES runs(task,due) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS task_outbox_pending ON task_outbox(state,created);
CREATE TABLE IF NOT EXISTS public_links(
 id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE,
 owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
 source TEXT NOT NULL REFERENCES resources ON DELETE CASCADE,
 leaf TEXT NOT NULL REFERENCES messages ON DELETE CASCADE,
 selection TEXT NOT NULL, fingerprint TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS links_owner ON public_links(owner,source);
CREATE INDEX IF NOT EXISTS links_expiry ON public_links(expires);
CREATE TRIGGER IF NOT EXISTS links_account AFTER UPDATE OF state,role ON accounts
 WHEN NEW.state <> 'active' OR OLD.role IS NOT NEW.role
 BEGIN
  DELETE FROM public_links WHERE owner=OLD.id;
 END;
CREATE TRIGGER IF NOT EXISTS links_resource AFTER UPDATE OF owner,project,deleted,expires,local ON resources
 WHEN OLD.owner IS NOT NEW.owner OR OLD.project IS NOT NEW.project OR NEW.deleted IS NOT NULL
   OR NEW.expires IS NOT NULL OR NEW.local=1
 BEGIN
  DELETE FROM public_links WHERE source=OLD.id OR source IN (SELECT id FROM resources WHERE project=OLD.id);
 END;
CREATE TRIGGER IF NOT EXISTS links_excluded AFTER UPDATE OF meta ON resources
 WHEN NEW.kind='chat' AND json_extract(NEW.meta,'$.exclude')
 BEGIN
  DELETE FROM public_links WHERE source=NEW.id;
 END;
CREATE TRIGGER IF NOT EXISTS links_message AFTER UPDATE OF owner,chat,parent,role,text,state ON messages
 WHEN OLD.owner IS NOT NEW.owner OR OLD.chat IS NOT NEW.chat OR OLD.parent IS NOT NEW.parent
   OR OLD.role IS NOT NEW.role OR OLD.text IS NOT NEW.text OR OLD.state IS NOT NEW.state
 BEGIN
  DELETE FROM public_links WHERE source=OLD.chat AND instr(selection,OLD.id)>0;
 END;
CREATE TABLE IF NOT EXISTS knowledge_index(
 owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
 file TEXT NOT NULL, rev INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('lexical','semantic')),
 fingerprint TEXT NOT NULL, profile TEXT NOT NULL, created INTEGER NOT NULL,
 count INTEGER NOT NULL, data BLOB NOT NULL,
 PRIMARY KEY(owner,file,rev,kind),
 FOREIGN KEY(file,rev) REFERENCES versions(object,rev) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS indexed_versions ON knowledge_index(file,rev);
PRAGMA user_version=1;
