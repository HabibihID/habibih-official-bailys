import { buildInteractiveContent, buildListMessage, generateWAMessageContent, replyButtonsToInteractive, wrapGroupStatusMessage } from 'baileys';
import { toImage, toSticker } from '../sticker.js';
import { isGroup, loadMedia, sniffMime } from '../util.js';
const DEFAULT_MIME = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', document: 'application/octet-stream', sticker: 'image/webp' };
const MEDIA_KINDS = Object.keys(DEFAULT_MIME);
const STATUS_KINDS = ['image', 'video', 'audio'];
const MEDIA_FIELDS = ['caption', 'fileName', 'gifPlayback', 'ptt', 'seconds', 'isAnimated', 'width', 'height'];
const ALBUM_CHILD = 1;
const UNPIN = 2;
const TRAY_ICON_PX = 96;
const PACK_COVER_PX = 252;
const pickDefined = (source, fields) => Object.fromEntries(fields.filter(f => source[f] !== undefined).map(f => [f, source[f]]));
const unixSeconds = (date) => Math.floor(+date / 1000);
const convertEvent = ({ startDate, endDate, location, isCancelled, call, messageSecret, ...rest }) => ({
    type: 'event', ...rest,
    startTime: unixSeconds(startDate),
    ...(endDate ? { endTime: unixSeconds(endDate) } : {}),
    ...(isCancelled ? { isCanceled: true } : {}),
    ...(location ? { location: { latitude: location.degreesLatitude, longitude: location.degreesLongitude, name: location.name, address: location.address } } : {})
});
/** Tombol salin di chat pribadi disembunyikan Android/iPhone tanpa bentuk khusus ini. */
const copyButtonFormatFor = (jid, { header, nativeFlow }) => {
    const hasCopyButton = nativeFlow?.buttons.some((b) => b.type === 'cta_copy' || b.name === 'cta_copy');
    if (!hasCopyButton || isGroup(jid))
        return 'interactive';
    return header?.image || header?.video || header?.document ? 'wrapped' : 'offer';
};
/** Menerjemahkan konten bergaya Baileys ke konten yang dimengerti zapo. */
export class ZapoContent {
    client;
    logger;
    maxMediaBytes;
    constructor(client, logger, maxMediaBytes) {
        this.client = client;
        this.logger = logger;
        this.maxMediaBytes = maxMediaBytes;
    }
    /** Sebagian konten (edit, forward) disampaikan lewat `options`, jadi objek itu ikut diisi. */
    async convert(jid, c, options) {
        if (c.edit)
            options.editKey = c.edit;
        if (c.forward) {
            // Edit caption mengirim ulang isi pesan yang sama; itu bukan pesan terusan.
            options.forward = !c.edit;
            return c.forward.message;
        }
        if (c.react)
            return { type: 'reaction', emoji: c.react.text ?? '', target: c.react.key };
        if (c.delete)
            return { type: 'revoke', target: c.delete };
        if (c.pin)
            return { type: c.type === UNPIN ? 'unpin' : 'pin', target: c.pin, durationSecs: c.time };
        if (c.keep)
            return { type: 'keep', target: c.keep };
        if (c.unkeep)
            return { type: 'unkeep', target: c.unkeep };
        const kind = MEDIA_KINDS.find(k => c[k]);
        if (kind)
            return this.convertMedia(kind, c);
        if (c.text !== undefined)
            return this.convertText(c.text, c.linkPreview);
        if (c.poll)
            return { type: 'poll', name: c.poll.name, options: c.poll.values, selectableCount: c.poll.selectableCount ?? 0 };
        if (c.event)
            return convertEvent(c.event);
        if (c.stickerPack)
            return this.convertStickerPack(c.stickerPack);
        if (c.interactive)
            return this.convertInteractive(jid, c.interactive);
        if (c.replyButtons)
            return this.convertInteractive(jid, replyButtonsToInteractive(c.replyButtons));
        if (c.list)
            return { listMessage: buildListMessage(c.list) };
        return this.buildWithoutMedia(c, `konten { ${Object.keys(c).join(', ')} }`);
    }
    /** `linkPreview: null` berarti tanpa pratinjau; bila tidak diisi, zapo membaca halaman link-nya sendiri. */
    async convertText(text, linkPreview) {
        if (linkPreview)
            return this.buildWithoutMedia({ text, linkPreview }, 'pratinjau link');
        return { type: 'text', text, ...(linkPreview === null ? { linkPreview: false } : {}) };
    }
    /** Postingan status grup. Bungkusnya dibuat sendiri karena zapo belum punya tipe khusus. */
    async convertGroupStatus(c, { backgroundColor, font }) {
        const kind = STATUS_KINDS.find(k => c[k]);
        if (!kind && c.text === undefined)
            throw new TypeError('[habibih] status grup di mesin zapo hanya mendukung teks, gambar, video, dan audio');
        const message = kind
            ? await this.uploadAsMessage(kind, c[kind], c, kind === 'audio' && c.ptt ? 'ptt' : kind)
            : await this.buildWithoutMedia({ text: c.text }, 'status teks', { backgroundColor, font });
        return wrapGroupStatusMessage(message);
    }
    async loadWithMime(kind, input, declaredMime) {
        const media = await loadMedia(input, this.maxMediaBytes);
        return { media, mimetype: declaredMime ?? sniffMime(media) ?? DEFAULT_MIME[kind] };
    }
    async convertMedia(kind, c) {
        const { media, mimetype } = await this.loadWithMime(kind, c[kind], c.mimetype);
        const albumLink = c.albumParentKey && { messageContextInfo: { messageAssociation: { associationType: ALBUM_CHILD, parentMessageKey: c.albumParentKey } } };
        return { type: kind === 'video' && c.ptv ? 'ptv' : kind, media, mimetype, ...pickDefined(c, MEDIA_FIELDS), ...albumLink };
    }
    async convertStickerPack({ name, publisher, cover, stickers, packId, description }) {
        const image = await loadMedia(cover, this.maxMediaBytes);
        const [trayIcon, coverThumbnail] = await Promise.all([toImage(image, 'png', TRAY_ICON_PX), toImage(image, 'jpg', PACK_COVER_PX)]);
        return {
            type: 'sticker-pack', name, publisher, stickerPackId: packId ?? crypto.randomUUID(),
            ...(description ? { packDescription: description } : {}),
            trayIcon: { media: trayIcon, fileName: 'tray.png' },
            coverThumbnail,
            stickers: await Promise.all(stickers.map(async ({ data, emojis = [] }, i) => ({
                media: await toSticker(data, {}, this.maxMediaBytes), fileName: `${i}.webp`, emojis, mimetype: 'image/webp'
            })))
        };
    }
    async convertInteractive(jid, interactive) {
        const nativeFlow = interactive.nativeFlow && { copyButtonFormat: copyButtonFormatFor(jid, interactive), ...interactive.nativeFlow };
        return (await buildInteractiveContent({ ...interactive, nativeFlow }, this.uploadHeader, this.logger));
    }
    uploadHeader = input => {
        const header = input;
        const kind = MEDIA_KINDS.find(k => header[k]);
        return this.uploadAsMessage(kind, header[kind], header);
    };
    async uploadAsMessage(kind, input, c, uploadType = kind) {
        const { media, mimetype } = await this.loadWithMime(kind, input, c.mimetype);
        const uploaded = await this.client.message.upload(media, { type: uploadType, mimetype });
        return { [`${kind}Message`]: { ...uploaded, mimetype, ...pickDefined(c, MEDIA_FIELDS) } };
    }
    async buildWithoutMedia(c, label, style = {}) {
        const upload = () => Promise.reject(new Error(`[habibih] ${label} belum didukung mesin zapo`));
        return (await generateWAMessageContent(c, { logger: this.logger, ...style, upload }));
    }
}
