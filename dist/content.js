import { Readable } from 'node:stream';
const MAX_QUICK_REPLY = 10;
export const toMedia = (input) => {
    if (typeof input === 'string')
        return { url: input };
    if (Buffer.isBuffer(input))
        return input;
    if (input instanceof Uint8Array)
        return Buffer.from(input);
    if (input instanceof Readable)
        return { stream: input };
    return input;
};
const fail = (message) => {
    throw new TypeError(`[habibih] ${message}`);
};
const toSections = (sections) => sections.map(section => ({
    ...(section.title ? { title: section.title } : {}),
    ...(section.highlightLabel ? { highlightLabel: section.highlightLabel } : {}),
    rows: section.rows.map(row => ({
        id: row.id ?? row.rowId ?? row.title,
        title: row.title,
        ...(row.description ? { description: row.description } : {}),
        ...(row.header ? { header: row.header } : {})
    }))
}));
/** Ubah satu tombol (format apa pun) ke bentuk resmi Baileys. */
export const toButton = (input) => {
    if (typeof input === 'string')
        return { type: 'quick_reply', id: input, text: input };
    const b = input;
    if (b.type && typeof b.type === 'string')
        return b;
    if (b.name && (b.buttonParamsJson !== undefined || b.params !== undefined))
        return b;
    if (b.nativeFlowInfo)
        return { name: b.nativeFlowInfo.name, buttonParamsJson: b.nativeFlowInfo.paramsJson ?? '{}' };
    if (b.quickReplyButton)
        return { type: 'quick_reply', id: b.quickReplyButton.id, text: b.quickReplyButton.displayText };
    if (b.urlButton)
        return { type: 'cta_url', text: b.urlButton.displayText, url: b.urlButton.url };
    if (b.callButton)
        return { type: 'cta_call', text: b.callButton.displayText, phoneNumber: b.callButton.phoneNumber };
    const text = b.text ?? b.displayText ?? b.buttonText?.displayText ?? b.title;
    if (!text)
        fail(`tombol tidak punya teks: ${JSON.stringify(input)}`);
    if (b.sections)
        return { type: 'single_select', title: text, sections: toSections(b.sections) };
    if (b.url)
        return { type: 'cta_url', text, url: b.url };
    if (b.copy !== undefined)
        return { type: 'cta_copy', text, code: String(b.copy) };
    if (b.call)
        return { type: 'cta_call', text, phoneNumber: String(b.call) };
    return { type: 'quick_reply', id: String(b.id ?? b.buttonId ?? text), text };
};
const isQuickReply = (b) => b.type === 'quick_reply' || b.name === 'quick_reply';
const isSelect = (b) => b.type === 'single_select';
const headerOf = (c) => {
    const header = {};
    if (c.title)
        header.title = c.title;
    if (c.subtitle)
        header.subtitle = c.subtitle;
    for (const kind of ['image', 'video', 'document'])
        if (c[kind])
            header[kind] = toMedia(c[kind]);
    if (c.document) {
        header.mimetype = c.mimetype ?? 'application/octet-stream';
        header.fileName = c.fileName ?? 'file';
    }
    return Object.keys(header).length ? header : undefined;
};
const bodyOf = (c) => c.body ?? c.text ?? c.caption ?? '';
const mentionsIn = (text) => [...text.matchAll(/@(\d{6,16})/g)].map(m => `${m[1]}@s.whatsapp.net`);
const baseOf = (c) => {
    const base = {};
    const mentions = c.mentions === true ? mentionsIn(bodyOf(c)) : c.mentions;
    if (mentions?.length)
        base.mentions = mentions;
    if (c.mentionAll)
        base.mentionAll = true;
    if (c.contextInfo)
        base.contextInfo = c.contextInfo;
    if (c.viewOnce)
        base.viewOnce = true;
    return base;
};
const buildList = (c, buttonText, sections) => {
    const clean = toSections(sections).map(({ title, rows }) => ({
        ...(title ? { title } : {}),
        rows: rows.map(({ id, title, description }) => ({ id, title, ...(description ? { description } : {}) }))
    }));
    if (!clean.some(s => s.rows.length))
        fail('list butuh minimal satu baris');
    const list = { body: bodyOf(c), buttonText, sections: clean };
    if (c.title)
        list.title = c.title;
    if (c.footer)
        list.footer = c.footer;
    return { list, ...baseOf(c) };
};
const buildButtons = (c, raw) => {
    const buttons = raw.map(toButton);
    const only = buttons[0];
    // single_select tidak tampil di iPhone & WhatsApp Web; list tampil di semua.
    if (buttons.length === 1 && isSelect(only) && !c.image && !c.video && !c.document) {
        return buildList(c, only.title, only.sections);
    }
    const quick = buttons.filter(isQuickReply).length;
    if (quick > MAX_QUICK_REPLY)
        fail(`maksimal ${MAX_QUICK_REPLY} tombol balasan (sekarang ${quick}). Pakai { sections } untuk menu panjang.`);
    if (!buttons.length && !c.offer)
        fail('buttons kosong');
    const interactive = { body: bodyOf(c), nativeFlow: { buttons } };
    const header = headerOf(c);
    if (header)
        interactive.header = header;
    if (c.footer)
        interactive.footer = c.footer;
    if (c.offer) {
        interactive.nativeFlow.limitedTimeOffer = {
            text: c.offer.text,
            ...(c.offer.code ? { copyCode: c.offer.code } : {}),
            ...(c.offer.url ? { url: c.offer.url } : {}),
            ...(c.offer.expires ? { expirationTime: c.offer.expires } : {})
        };
    }
    return { interactive, ...baseOf(c) };
};
const buildCarousel = (c) => ({
    interactive: {
        body: bodyOf(c),
        ...(c.footer ? { footer: c.footer } : {}),
        carousel: {
            cards: c.cards.map((card, i) => {
                const header = headerOf(card);
                if (!header?.image && !header?.video)
                    fail(`kartu carousel ke-${i + 1} wajib punya image atau video`);
                return {
                    header: header,
                    body: bodyOf(card),
                    ...(card.footer ? { footer: card.footer } : {}),
                    buttons: card.buttons.map(toButton)
                };
            })
        }
    },
    ...baseOf(c)
});
const vcard = (c) => {
    const phone = c.phone.replace(/\D/g, '');
    const clean = (s) => s.replace(/[\r\n]+/g, ' ');
    return {
        displayName: c.name,
        vcard: ['BEGIN:VCARD', 'VERSION:3.0', `FN:${clean(c.name)}`, ...(c.org ? [`ORG:${clean(c.org)};`] : []), `TEL;type=CELL;type=VOICE;waid=${phone}:+${phone}`, 'END:VCARD'].join('\n')
    };
};
const MAX_CTA = 3;
const warned = new Set();
/** Masalah tombol yang membuat pesan tidak tampil di sebagian perangkat, atau `undefined`. */
export const buttonProblem = (content) => {
    const { interactive } = content;
    const sets = interactive?.carousel ? interactive.carousel.cards.map(card => card.buttons) : [interactive?.nativeFlow?.buttons ?? []];
    for (const buttons of sets) {
        const quick = buttons.filter(isQuickReply).length;
        if (quick && quick < buttons.length)
            return 'tombol balasan dicampur dengan tombol link/salin/telepon; WhatsApp Web tidak menampilkannya. Pisahkan jadi dua pesan.';
        if (!quick && buttons.length > MAX_CTA)
            return `ada ${buttons.length} tombol link/salin/telepon; lebih dari ${MAX_CTA} tidak tampil di sebagian perangkat.`;
        if (buttons.some(isSelect))
            return 'tombol daftar (single_select) tidak tampil di iPhone dan WhatsApp Web. Kirim { sections } tanpa gambar atau tombol lain.';
    }
    return undefined;
};
/** Tulis peringatan di terminal, sekali untuk tiap jenis masalah. */
export const warnButtons = (content) => {
    const problem = buttonProblem(content);
    if (problem && !warned.has(problem)) {
        warned.add(problem);
        console.warn(`[habibih] Peringatan: ${problem}`);
    }
    return content;
};
/**
 * Ubah konten gaya santai / gaya fork lama menjadi konten resmi Baileys.
 * Konten yang sudah resmi diteruskan apa adanya.
 */
export const normalizeContent = (input) => {
    if (typeof input === 'string')
        return { text: input };
    if (!input || typeof input !== 'object')
        fail('konten pesan kosong');
    let c = input;
    // Bentuk fork: { interactiveMessage: { title, footer, image, buttons | nativeFlowMessage: { buttons } } }
    if (c.interactiveMessage) {
        const { interactiveMessage: im, ...rest } = c;
        const plain = (v) => (v && typeof v === 'object' && 'text' in v ? v.text : v);
        c = {
            ...rest, ...im,
            body: plain(im.body) ?? im.text ?? im.caption ?? (im.footer || im.header ? im.title : undefined) ?? '',
            footer: plain(im.footer),
            title: im.header?.title ?? (im.body || im.text ? im.title : undefined),
            buttons: im.buttons ?? im.nativeFlowMessage?.buttons
        };
    }
    if (c.cards)
        return buildCarousel(c);
    const buttons = c.buttons ?? c.interactiveButtons ?? c.templateButtons;
    if (Array.isArray(buttons))
        return buildButtons(c, buttons);
    if (Array.isArray(c.sections))
        return buildList(c, c.buttonText ?? 'Pilih', c.sections);
    if (c.poll && !c.poll.values) {
        const { options, multiple, ...poll } = c.poll;
        if (!options?.length)
            fail('poll butuh options');
        return { ...c, poll: { selectableCount: multiple ? 0 : 1, ...poll, values: options }, ...baseOf(c) };
    }
    if (c.location && c.location.latitude !== undefined) {
        const { latitude, longitude, ...rest } = c.location;
        return { ...c, location: { degreesLatitude: latitude, degreesLongitude: longitude, ...rest } };
    }
    if (c.contact) {
        const contacts = [c.contact].flat().map(vcard);
        return { contacts: { displayName: contacts[0].displayName, contacts } };
    }
    const out = { ...c };
    for (const kind of ['image', 'video', 'audio', 'document', 'sticker'])
        if (out[kind])
            out[kind] = toMedia(out[kind]);
    if (out.document && !out.mimetype)
        out.mimetype = 'application/octet-stream';
    if (out.mentions === true)
        out.mentions = mentionsIn(bodyOf(out));
    return out;
};
