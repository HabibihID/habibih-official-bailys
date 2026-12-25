import { tag } from '../util.js';
export { consoleLog } from './console.js';
const always = () => true;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:chat\.whatsapp\.com|wa\.me|t\.me)\/\S+/gi;
/** Hapus link dari non-admin. Bot harus admin. */
export const antiLink = ({ enabled = always, kick = false, allow = [], onlyGroupLinks = false, warning = (m) => ({ text: `${tag(m.sender)} dilarang kirim link di sini.`, mentions: [m.sender] }) } = {}) => (client) => {
    client.use(async (m, next) => {
        const links = m.isGroup && !m.fromMe ? m.text.match(LINK) ?? [] : [];
        const bad = links.some(l => (onlyGroupLinks ? /chat\.whatsapp\.com/i.test(l) : !allow.some(d => {
            const host = l.replace(/^https?:\/\//i, '').split(/[/?#:]/)[0].toLowerCase();
            return host === d || host.endsWith(`.${d}`);
        })));
        if (!bad || !(await enabled(m.chat)) || client.isOwner(m) || (await client.isAdmin(m.chat, m.sender)) || !(await client.isBotAdmin(m.chat)))
            return next();
        await m.delete();
        await m.send(warning(m));
        if (kick)
            await client.group(m.chat).kick(m.sender);
    });
};
/** Sambut anggota baru dan pamitan. Kembalikan `null` untuk tidak mengirim apa-apa. */
export const welcome = ({ enabled = always, join = (who, g) => ({ text: `Halo ${tag(who)}, selamat datang di *${g.name}*!`, mentions: [who] }), leave = (who, _g) => ({ text: `Sampai jumpa ${tag(who)}.`, mentions: [who] }) } = {}) => (client) => {
    client.on('members', async ({ group, action, members }) => {
        if ((action !== 'add' && action !== 'remove') || !(await enabled(group)))
            return;
        if (members.some(who => who === client.me?.id || who === client.me?.lid))
            return;
        const info = await client.groupInfo(group);
        for (const who of members) {
            const content = (action === 'add' ? join : leave)(who, info);
            if (content)
                await client.send(group, content);
        }
    });
};
/** Tolak telepon masuk otomatis. */
export const antiCall = ({ message = 'Maaf, bot tidak bisa menerima telepon.', block = false } = {}) => (client) => {
    client.on('call', async (call) => {
        if (call.isGroup)
            return;
        await call.reject();
        if (message)
            await client.send(call.from, message);
        if (block)
            await client.block(call.from);
    });
};
/** Tampilkan lagi pesan teks/media yang dihapus anggota. Beri tahu anggota grup kalau fitur ini aktif. */
export const antiDelete = ({ enabled = always } = {}) => (client) => {
    client.on('delete', async ({ chat, message }) => {
        if (!message || message.fromMe || message.isViewOnce || !(await enabled(chat)))
            return;
        await client.send(chat, { text: `${tag(message.sender)} menghapus pesan ini:`, mentions: [message.sender] });
        await message.forward(chat);
    });
};
