'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const { randCode, token } = require('./util');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'jj.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS stores(id INTEGER PRIMARY KEY, name TEXT NOT NULL, address TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS counters(id INTEGER PRIMARY KEY, store_id INTEGER NOT NULL REFERENCES stores(id), name TEXT NOT NULL, token TEXT UNIQUE NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT, role TEXT NOT NULL CHECK(role IN('owner','staff')), pw_hash TEXT NOT NULL, store_id INTEGER, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, subject_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT, points INTEGER NOT NULL DEFAULT 0 CHECK(points>=0), marketing_opt_in INTEGER NOT NULL DEFAULT 0, store_id INTEGER, created_via TEXT, created_by_user INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS otps(phone TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS checkins(id INTEGER PRIMARY KEY, counter_id INTEGER NOT NULL, store_id INTEGER NOT NULL, member_id INTEGER NOT NULL REFERENCES members(id), status TEXT NOT NULL DEFAULT 'waiting', via TEXT, is_new INTEGER NOT NULL DEFAULT 0, draft_receipt TEXT, draft_amount TEXT, created_at INTEGER NOT NULL, done_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_checkin_q ON checkins(counter_id, status, id);
CREATE TABLE IF NOT EXISTS transactions(id INTEGER PRIMARY KEY, store_id INTEGER NOT NULL, counter_id INTEGER, member_id INTEGER NOT NULL, receipt_no TEXT NOT NULL, receipt_key TEXT NOT NULL, amount_cents INTEGER NOT NULL, points_earned INTEGER NOT NULL, points_before INTEGER NOT NULL, points_after INTEGER NOT NULL, voucher_id INTEGER, voucher_face_cents INTEGER, staff_id INTEGER, checkin_id INTEGER, request_id TEXT, corrected INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(store_id, receipt_key));
CREATE INDEX IF NOT EXISTS ix_txn_member ON transactions(member_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_txn_checkin ON transactions(checkin_id) WHERE checkin_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS corrections(id INTEGER PRIMARY KEY, txn_id INTEGER NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL, points_delta INTEGER NOT NULL, reason TEXT NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL, delta INTEGER NOT NULL, balance_after INTEGER NOT NULL, type TEXT NOT NULL, ref_id INTEGER, note TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ledger_m ON ledger(member_id, id);
CREATE TABLE IF NOT EXISTS tiers(id INTEGER PRIMARY KEY, points INTEGER UNIQUE NOT NULL, value_cents INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS campaigns(id INTEGER PRIMARY KEY, uuid TEXT UNIQUE NOT NULL, name TEXT NOT NULL, face_cents INTEGER NOT NULL, min_spend_cents INTEGER NOT NULL, applies_to TEXT NOT NULL, validity_type TEXT NOT NULL, valid_until INTEGER, valid_days INTEGER, audience TEXT, created_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vouchers(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, member_id INTEGER NOT NULL REFERENCES members(id), campaign_id INTEGER REFERENCES campaigns(id), source TEXT NOT NULL, points_cost INTEGER, face_cents INTEGER NOT NULL, min_spend_cents INTEGER NOT NULL DEFAULT 0, applies_to TEXT NOT NULL DEFAULT 'shoes', issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', lock_counter_id INTEGER, lock_user_id INTEGER, locked_at INTEGER, lock_pre_cents INTEGER, used_txn_id INTEGER, used_at INTEGER, redeem_request_id TEXT UNIQUE, UNIQUE(campaign_id, member_id));
CREATE INDEX IF NOT EXISTS ix_v_member ON vouchers(member_id);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, member_id INTEGER NOT NULL, voucher_id INTEGER, to_phone TEXT, status TEXT NOT NULL, error TEXT, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, sent_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notif_member ON notifications(member_id) WHERE kind='new_member';
CREATE UNIQUE INDEX IF NOT EXISTS ux_notif_voucher ON notifications(voucher_id) WHERE kind='voucher';
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, to_phone TEXT, template TEXT, params TEXT, ok INTEGER, created_at INTEGER);
`);

const get = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
const getSetting = (k, d) => { const r = get('SELECT value FROM settings WHERE key=?', k); return r ? r.value : d; };
const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));

// 首次启动的默认资料
if (!get('SELECT 1 FROM stores')) {
  run("INSERT INTO stores(name,address) VALUES('Sungei Wang Plaza F063/F064','Sungei Wang Plaza, Kuala Lumpur')");
  run("INSERT INTO counters(store_id,name,token) VALUES(1,'柜台 1',?)", token().slice(0, 16));
}
if (!get('SELECT 1 FROM tiers')) {
  for (const [p, v] of [[300, 15], [500, 25], [700, 35], [900, 45], [1000, 50]]) run('INSERT INTO tiers(points,value_cents) VALUES(?,?)', p, v * 100);
}
if (getSetting('owner_notify_phone') === undefined) setSetting('owner_notify_phone', '+60102676586');
if (getSetting('points_voucher_days') === undefined) setSetting('points_voucher_days', '90');

module.exports = { db, get, all, run, tx, getSetting, setSetting, DATA_DIR };
