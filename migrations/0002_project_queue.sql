CREATE INDEX IF NOT EXISTS project_chat_queue
ON records(kind, json_extract(data,'$.status'), json_extract(data,'$.createdAt'))
WHERE kind='chat' AND scope LIKE 'project:%';
