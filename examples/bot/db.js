import { JsonDB } from 'habibih-official-bailys'

const db = new JsonDB('./data/db.json', { groups: {} })

/** Pengaturan satu grup; dibuat otomatis saat pertama diminta. */
export const groupSettings = jid => (db.data.groups[jid] ??= { welcome: false, antilink: false })
export const saveDb = () => db.save()
