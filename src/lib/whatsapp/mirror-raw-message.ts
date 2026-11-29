import type { WAMessage } from '@whiskeysockets/baileys';
type MessageCodec = Pick<typeof import('@whiskeysockets/baileys').proto.WebMessageInfo, 'encode' | 'decode'>;

/** Protobuf retains the binary keys needed to download media after a restart. */
export function encodeMirrorRawMessage(message: WAMessage, codec: MessageCodec) {
  return { wire: Buffer.from(codec.encode(message).finish()).toString('base64'),
    key: message.key, receivedAt: Date.now() };
}

export function decodeMirrorRawMessage(payload: Record<string, unknown>, codec: MessageCodec): WAMessage {
  const message = codec.decode(Buffer.from(String(payload.wire), 'base64')) as WAMessage;
  message.key = { ...message.key, ...payload.key as WAMessage['key'] };
  // The same receipt must never generate a different identity/timestamp on retry.
  if (!message.key.id) message.key.id = `mirror-${String(payload.deliveryId)}`;
  if (!message.messageTimestamp) message.messageTimestamp = Number(payload.receivedAt);
  return message;
}
