export class Store {
  constructor(db) { this.db = db }
  query(sql, ...args) { return this.db.prepare(sql).bind(...args) }
  async list(scope, kind) {
    const {results} = await this.query(
      'SELECT data FROM records WHERE scope=? AND kind=? ORDER BY rowid', scope, kind
    ).all()
    return results.map(row => JSON.parse(row.data))
  }
  async get(scope, kind, id) {
    const row = await this.query('SELECT data FROM records WHERE scope=? AND kind=? AND id=?', scope, kind, id).first()
    return row ? JSON.parse(row.data) : null
  }
  async put(scope, kind, data) {
    const row = {...data, id: data.id ?? crypto.randomUUID()}
    await this.query('INSERT OR REPLACE INTO records VALUES (?,?,?,?)', scope, kind, row.id, JSON.stringify(row)).run()
    return row
  }
  async create(scope, kind, row) {
    const result = await this.query('INSERT OR IGNORE INTO records VALUES (?,?,?,?)',
      scope, kind, row.id, JSON.stringify(row)).run()
    if(result.meta.changes===1&&kind==='work_notice')this.db.transition?.(kind,{},row)
    return result.meta.changes === 1
  }
  async change(scope, kind, previous, next) {
    const result = await this.query('UPDATE records SET data=? WHERE scope=? AND kind=? AND id=? AND data=?',
      JSON.stringify(next), scope, kind, previous.id, JSON.stringify(previous)).run()
    if(result.meta.changes===1)this.db.transition?.(kind,previous,next)
    return result.meta.changes === 1
  }
  async remove(scope, kind, id) {
    await this.query('DELETE FROM records WHERE scope=? AND kind=? AND id=?', scope, kind, id).run()
  }
}
