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
CREATE TABLE IF NOT EXISTS library_visits(
 owner TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
 object TEXT NOT NULL REFERENCES resources ON DELETE CASCADE,
 opened INTEGER NOT NULL, PRIMARY KEY(owner,object));
CREATE INDEX IF NOT EXISTS visit_cleanup ON library_visits(opened);
CREATE TRIGGER IF NOT EXISTS clear_visits_on_trash AFTER UPDATE OF deleted ON resources
 WHEN NEW.deleted IS NOT NULL AND NEW.kind='file'
 BEGIN DELETE FROM library_visits WHERE object=NEW.id; END;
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
-- v2 keeps existing v1 records in place. Older programs cannot enforce the
-- additional memory policy and must refuse to open an upgraded workspace.
CREATE TABLE IF NOT EXISTS memory_flags(
 memory TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
 paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1)),
 local INTEGER NOT NULL DEFAULT 0 CHECK(local IN (0,1)),
 automatic INTEGER NOT NULL DEFAULT 0 CHECK(automatic IN (0,1)));
CREATE INDEX IF NOT EXISTS memory_by_owner ON memories(owner,updated DESC);
CREATE INDEX IF NOT EXISTS memory_by_source ON memories(source);
CREATE INDEX IF NOT EXISTS memory_descendants ON messages(parent);
INSERT OR IGNORE INTO memory_flags(memory,local,automatic)
 SELECT m.id,coalesce(r.local,m.source IS NOT NULL),
        m.created=m.updated AND EXISTS(SELECT 1 FROM messages u WHERE u.chat=m.source AND u.owner=m.owner
                AND json_extract(u.meta,'$.memorySaved')=m.id)
 FROM memories m LEFT JOIN resources r ON r.id=m.source AND r.owner=m.owner;
CREATE TRIGGER IF NOT EXISTS memory_source_local AFTER UPDATE OF local ON resources
 WHEN NEW.kind='chat' AND NEW.local=1 AND OLD.local=0
 BEGIN
  UPDATE memory_flags SET local=1 WHERE memory IN
    (SELECT id FROM memories WHERE source=NEW.id AND owner=NEW.owner);
 END;
-- Opt-in search membership only. Index keys never contain text or embeddings.
CREATE TABLE IF NOT EXISTS history_index(
 message TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
 owner TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 chat TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
 created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS history_owner ON history_index(owner,created DESC);
CREATE INDEX IF NOT EXISTS history_chat ON history_index(chat);
CREATE VIEW IF NOT EXISTS history_candidates AS
 SELECT m.id AS message,m.owner,r.id AS chat,m.created FROM messages m
 JOIN resources r ON r.id=m.chat AND r.owner=m.owner JOIN accounts a ON a.id=m.owner
 WHERE a.state='active' AND json_extract(a.prefs,'$.historySearch')=1
 AND r.kind='chat' AND r.project IS NULL AND r.deleted IS NULL AND r.expires IS NULL
 AND NOT coalesce(json_extract(r.meta,'$.exclude'),0)
 AND NOT coalesce(json_extract(r.meta,'$.assistantTest'),0)
 AND NOT coalesce(json_extract(r.meta,'$.sourceRestricted'),0)
 AND NOT coalesce(json_extract(r.meta,'$.noPersonal'),0)
 AND m.role='user' AND m.state='done' AND length(m.text)>0
 AND NOT coalesce(json_extract(m.meta,'$.omitFromContext'),0)
 AND NOT coalesce(json_extract(m.meta,'$.noHistory'),0)
 AND NOT coalesce(json_extract(m.meta,'$.private'),0)
 AND NOT coalesce(json_extract(m.meta,'$.accountOnly'),0)
 AND NOT coalesce(json_array_length(m.meta,'$.files'),0)
 AND NOT coalesce(json_array_length(m.meta,'$.inherited'),0)
 AND NOT coalesce(json_array_length(m.meta,'$.context'),0)
 AND json_extract(m.meta,'$.memorySaved') IS NULL
 AND json_extract(m.meta,'$.memorySource') IS NULL
 AND json_extract(m.meta,'$.memoryOffer') IS NULL;
CREATE TRIGGER IF NOT EXISTS history_added AFTER INSERT ON messages WHEN NEW.role='user'
 BEGIN
  INSERT OR IGNORE INTO history_index SELECT * FROM history_candidates WHERE message=NEW.id;
 END;
CREATE TRIGGER IF NOT EXISTS history_changed AFTER UPDATE OF owner,chat,text,state,role,meta ON messages
 WHEN NEW.role='user' OR OLD.role='user'
 BEGIN
  DELETE FROM history_index WHERE message=OLD.id;
  INSERT OR IGNORE INTO history_index SELECT * FROM history_candidates WHERE message=NEW.id;
 END;
CREATE TRIGGER IF NOT EXISTS history_profile AFTER UPDATE OF state,prefs ON accounts
 WHEN OLD.state IS NOT NEW.state
 OR json_extract(OLD.prefs,'$.historySearch') IS NOT json_extract(NEW.prefs,'$.historySearch')
 BEGIN
  DELETE FROM history_index WHERE owner=OLD.id;
  INSERT OR IGNORE INTO history_index SELECT * FROM history_candidates WHERE owner=NEW.id;
 END;
CREATE TRIGGER IF NOT EXISTS history_resource AFTER UPDATE OF meta,project,deleted,expires,owner ON resources
 WHEN NEW.kind='chat' AND (
 OLD.project IS NOT NEW.project OR OLD.deleted IS NOT NEW.deleted OR OLD.expires IS NOT NEW.expires
 OR OLD.owner IS NOT NEW.owner
 OR json_extract(OLD.meta,'$.exclude') IS NOT json_extract(NEW.meta,'$.exclude')
 OR json_extract(OLD.meta,'$.noPersonal') IS NOT json_extract(NEW.meta,'$.noPersonal')
 OR json_extract(OLD.meta,'$.assistantTest') IS NOT json_extract(NEW.meta,'$.assistantTest')
 OR json_extract(OLD.meta,'$.sourceRestricted') IS NOT json_extract(NEW.meta,'$.sourceRestricted'))
 BEGIN
  DELETE FROM history_index WHERE chat=NEW.id;
  INSERT OR IGNORE INTO history_index SELECT * FROM history_candidates WHERE chat=NEW.id;
 END;
INSERT OR IGNORE INTO history_index SELECT * FROM history_candidates;
-- v3 binds group conversations to project roles and protects explicit model
-- mentions. Receipts contain only immutable post references and digests.
CREATE TABLE IF NOT EXISTS team_receipts(
 id TEXT PRIMARY KEY, message TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
 payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS team_notes(
 project TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
 rev INTEGER NOT NULL CHECK(rev>0), author TEXT REFERENCES accounts(id) ON DELETE SET NULL,
 changed INTEGER NOT NULL,text TEXT NOT NULL, PRIMARY KEY(project,rev));
-- The internal directory pins existing versions. It cannot grant permissions,
-- store an executable, or copy a private definition into a separate resource.
CREATE TABLE IF NOT EXISTS extension_releases(
 id TEXT PRIMARY KEY, object TEXT NOT NULL, rev INTEGER NOT NULL,
 submitted_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 reviewer TEXT REFERENCES accounts(id) ON DELETE SET NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','approved','published','rejected','withdrawn','retired')),
 stamp TEXT NOT NULL, audience TEXT NOT NULL CHECK(json_valid(audience)),
 created INTEGER NOT NULL, reviewed INTEGER, published INTEGER, ended INTEGER,
 FOREIGN KEY(object,rev) REFERENCES versions(object,rev) ON DELETE CASCADE);
CREATE UNIQUE INDEX IF NOT EXISTS extension_active ON extension_releases(object) WHERE ended IS NULL;
CREATE INDEX IF NOT EXISTS extension_status ON extension_releases(state,created DESC);
CREATE INDEX IF NOT EXISTS extension_author ON extension_releases(submitted_by,created DESC);
CREATE TRIGGER IF NOT EXISTS extension_change AFTER UPDATE OF rev,owner,deleted,project,expires,local,name,meta ON resources
 WHEN NEW.rev!=OLD.rev OR NEW.owner!=OLD.owner OR NEW.deleted IS NOT OLD.deleted
 OR NEW.project IS NOT OLD.project OR NEW.expires IS NOT OLD.expires OR NEW.local!=OLD.local
 OR NEW.name!=OLD.name OR NEW.meta!=OLD.meta
 BEGIN
  UPDATE extension_releases SET state='retired',ended=CAST(strftime('%s','now') AS INTEGER)*1000,audience='[]'
   WHERE object=NEW.id AND ended IS NULL;
 END;
CREATE TRIGGER IF NOT EXISTS extension_unshare AFTER DELETE ON grants
 BEGIN
  UPDATE extension_releases SET state='retired',ended=CAST(strftime('%s','now') AS INTEGER)*1000,audience='[]'
   WHERE object=OLD.object AND ended IS NULL AND EXISTS (
    SELECT 1 FROM json_each(extension_releases.audience) a
     WHERE json_extract(a.value,'$.type')=OLD.audience AND json_extract(a.value,'$.id')=OLD.target);
 END;
-- grant() uses INSERT OR REPLACE. SQLite may omit the DELETE trigger during a
-- replacement, so re-check selected targets when the replacement arrives.
CREATE TRIGGER IF NOT EXISTS extension_grant AFTER INSERT ON grants
 BEGIN
  UPDATE extension_releases SET state='retired',ended=CAST(strftime('%s','now') AS INTEGER)*1000,audience='[]'
   WHERE object=NEW.object AND ended IS NULL AND EXISTS (
    SELECT 1 FROM json_each(extension_releases.audience) a
     WHERE json_extract(a.value,'$.type')=NEW.audience AND json_extract(a.value,'$.id')=NEW.target
     AND (json_extract(a.value,'$.expires') IS NOT NEW.expires OR
          NOT EXISTS (SELECT 1 FROM json_each(NEW.actions) WHERE value='use')));
 END;
CREATE TRIGGER IF NOT EXISTS extension_account AFTER UPDATE OF state,role ON accounts
 WHEN NEW.state!='active' OR (OLD.role='admin' AND NEW.role!='admin')
 BEGIN
  UPDATE extension_releases SET state='retired',ended=CAST(strftime('%s','now') AS INTEGER)*1000,audience='[]'
   WHERE ended IS NULL AND (reviewer=NEW.id OR (submitted_by=NEW.id AND NEW.state!='active'));
  UPDATE audit SET actor=NULL WHERE NEW.state='archived' AND NEW.password='' AND actor=NEW.id AND action LIKE 'extension.%';
 END;
CREATE TRIGGER IF NOT EXISTS extension_retired AFTER UPDATE OF state ON extension_releases
 WHEN OLD.state!='retired' AND NEW.state='retired'
 BEGIN
  INSERT INTO audit(at,action,target,result) VALUES(NEW.ended,'extension.retire',NEW.id,'ok');
 END;
PRAGMA user_version=3;
