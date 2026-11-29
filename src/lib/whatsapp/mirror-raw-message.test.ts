import { describe, expect, it } from 'vitest';
import { proto, type WAMessage } from '@whiskeysockets/baileys';
import { encodeMirrorRawMessage, decodeMirrorRawMessage } from './mirror-raw-message';

describe('raw Mirror persistence', () => {
  it('preserves binary media keys, timestamp and peer identity through JSON and protobuf', () => {
    const original = { key: { id: 'provider-1', remoteJid: '123@lid', remoteJidAlt: '5599999999999@s.whatsapp.net' },
      messageTimestamp: 1792890000, message: { imageMessage: { mediaKey: Buffer.from([0,128,255]),
        fileSha256: Buffer.from([11,22,33]), caption: 'fixture', mimetype: 'image/jpeg' } } } as WAMessage;
    const saved = JSON.parse(JSON.stringify({ ...encodeMirrorRawMessage(original,proto.WebMessageInfo), deliveryId: 'stable' }));
    const recovered = decodeMirrorRawMessage(saved,proto.WebMessageInfo);
    expect(Buffer.from(recovered.message!.imageMessage!.mediaKey!)).toEqual(Buffer.from([0,128,255]));
    expect(Number(recovered.messageTimestamp)).toBe(1792890000);
    expect(recovered.key).toEqual(original.key);
  });
  it('uses a stable fallback identity and timestamp across repeated recovery', () => {
    const saved = { ...encodeMirrorRawMessage({ key: { remoteJid: 'test' }, message: { conversation: 'test' } } as WAMessage,proto.WebMessageInfo), deliveryId: 'same' };
    const first = decodeMirrorRawMessage(saved,proto.WebMessageInfo), second = decodeMirrorRawMessage(saved,proto.WebMessageInfo);
    expect(first.key.id).toBe('mirror-same');
    expect(first.messageTimestamp).toBe(second.messageTimestamp);
  });
});
