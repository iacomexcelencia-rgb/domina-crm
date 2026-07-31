-- Keep a single inbox conversation for each contact inside an account.
-- Parallel WhatsApp text/media events used to pass the application lookup
-- together and create fragmented conversations for the same contact.

CREATE TEMP TABLE duplicate_conversation_groups ON COMMIT DROP AS
SELECT
  account_id,
  contact_id,
  (ARRAY_AGG(id ORDER BY created_at ASC, id ASC))[1] AS survivor_id,
  COALESCE(SUM(unread_count), 0)::INTEGER AS total_unread
FROM conversations
GROUP BY account_id, contact_id
HAVING COUNT(*) > 1;

CREATE TEMP TABLE conversation_merge_map ON COMMIT DROP AS
SELECT
  conversation.id AS duplicate_id,
  duplicate_group.survivor_id
FROM conversations AS conversation
JOIN duplicate_conversation_groups AS duplicate_group
  ON duplicate_group.account_id = conversation.account_id
 AND duplicate_group.contact_id = conversation.contact_id
WHERE conversation.id <> duplicate_group.survivor_id;

UPDATE messages AS message
SET conversation_id = merge_map.survivor_id
FROM conversation_merge_map AS merge_map
WHERE message.conversation_id = merge_map.duplicate_id;

UPDATE deals AS deal
SET conversation_id = merge_map.survivor_id
FROM conversation_merge_map AS merge_map
WHERE deal.conversation_id = merge_map.duplicate_id;

UPDATE flow_runs AS flow_run
SET conversation_id = merge_map.survivor_id
FROM conversation_merge_map AS merge_map
WHERE flow_run.conversation_id = merge_map.duplicate_id;

UPDATE notifications AS notification
SET conversation_id = merge_map.survivor_id
FROM conversation_merge_map AS merge_map
WHERE notification.conversation_id = merge_map.duplicate_id;

UPDATE conversations AS survivor
SET unread_count = duplicate_group.total_unread
FROM duplicate_conversation_groups AS duplicate_group
WHERE survivor.id = duplicate_group.survivor_id;

WITH latest_message AS (
  SELECT DISTINCT ON (duplicate_group.survivor_id)
    duplicate_group.survivor_id,
    message.created_at,
    COALESCE(
      message.content_text,
      '[' || message.content_type || ']'
    ) AS preview
  FROM duplicate_conversation_groups AS duplicate_group
  JOIN messages AS message
    ON message.conversation_id = duplicate_group.survivor_id
  ORDER BY
    duplicate_group.survivor_id,
    message.created_at DESC,
    message.id DESC
)
UPDATE conversations AS survivor
SET
  last_message_at = latest_message.created_at,
  last_message_text = latest_message.preview,
  updated_at = GREATEST(survivor.updated_at, latest_message.created_at)
FROM latest_message
WHERE survivor.id = latest_message.survivor_id;

DELETE FROM conversations AS conversation
USING conversation_merge_map AS merge_map
WHERE conversation.id = merge_map.duplicate_id;

CREATE UNIQUE INDEX IF NOT EXISTS conversations_account_contact_key
  ON conversations(account_id, contact_id);
