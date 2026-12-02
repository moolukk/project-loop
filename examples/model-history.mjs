import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openHistory(pairingId, key) {
  const root = process.env.LOOP_MODEL_STATE_DIR || join(homedir(), '.project-loop', 'local-model');
  const dir = join(root, pairingId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw Error('Invalid local model state directory.');
  chmodSync(dir, 0o700);
  const database = join(dir, 'sessions.sqlite');
  const file = lstatSync(database, {throwIfNoEntry:false});
  if (file && !file.isFile()) throw Error('Invalid local model state file.');
  const db = new DatabaseSync(database);
  chmodSync(database, 0o600);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS turns (run TEXT UNIQUE, session TEXT, prompt TEXT, reply TEXT);
    CREATE TABLE IF NOT EXISTS outbox (run TEXT PRIMARY KEY, session TEXT, prompt TEXT, reply TEXT, envelope BLOB);`);

  function settle(run, delivered) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT * FROM outbox WHERE run=?').get(run);
      if (row && delivered) {
        db.prepare('INSERT OR IGNORE INTO turns VALUES (?, ?, ?, ?)').run(run, row.session, row.prompt, row.reply);
        db.prepare('DELETE FROM turns WHERE session=? AND rowid NOT IN (SELECT rowid FROM turns WHERE session=? ORDER BY rowid DESC LIMIT 12)').run(row.session, row.session);
      }
      db.prepare('DELETE FROM outbox WHERE run=?').run(run);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  return {
    create(id) { db.prepare('INSERT INTO sessions VALUES (?)').run(id); },
    read(id) {
      if (!db.prepare('SELECT 1 FROM sessions WHERE id=?').get(id)) throw Error('This session is unavailable in the paired local store.');
      return db.prepare('SELECT prompt,reply FROM turns WHERE session=? ORDER BY rowid').all(id).flatMap(row =>
        [{role:'user', content:row.prompt}, {role:'assistant', content:row.reply}]);
    },
    stage(job, session, result) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(job.runId));
      const data = Buffer.concat([cipher.update(JSON.stringify({lease:job.lease, result})), cipher.final()]);
      const envelope = Buffer.concat([nonce, cipher.getAuthTag(), data]);
      db.prepare('INSERT INTO outbox VALUES (?, ?, ?, ?, ?)').run(job.runId, session, job.prompt, (result.content || result.summary).slice(0, 4000), envelope);
      return delivered => settle(job.runId, delivered);
    },
    async recover(finish) {
      for (const row of db.prepare('SELECT run,envelope FROM outbox ORDER BY rowid').all()) {
        const bytes = Buffer.from(row.envelope), decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
        decipher.setAAD(Buffer.from(row.run)); decipher.setAuthTag(bytes.subarray(12,28));
        const {lease, result} = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
        settle(row.run, await finish({runId:row.run, lease}, result));
      }
    },
    close() { db.close(); },
  };
}
