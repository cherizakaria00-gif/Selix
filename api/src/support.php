<?php
declare(strict_types=1);

/** Accès à une demande par son client, un administrateur ou le commercial assigné. */
function support_request_for(array $actor, string $id): array
{
    $row = q('SELECT * FROM selix_support_requests WHERE id = ?', [$id])->fetch();
    if (!$row) throw new HttpError(404, 'Demande introuvable.');
    $allowed = $actor['role'] === 'admin'
        || ($actor['role'] === 'user' && $row['user_id'] === $actor['id'])
        || ($actor['role'] === 'commercial' && $row['assigned_to'] === $actor['id']);
    if (!$allowed) throw new HttpError(403, 'Accès à cette demande refusé.');
    return $row;
}

function support_create_request(array $actor, string $reason): array
{
    if ($actor['role'] !== 'user') throw new HttpError(403, 'Compte client requis.');
    if (!in_array($reason, ['llm_unavailable', 'unclear_audio'], true)) throw new HttpError(400, 'Motif invalide.');
    $existing = q("SELECT * FROM selix_support_requests WHERE user_id = ? AND status IN ('waiting', 'active') ORDER BY created_at DESC", [$actor['id']])->fetch();
    if ($existing) return $existing;
    $id = new_id('support');
    $now = now_ms();
    q('INSERT INTO selix_support_requests (id, user_id, assigned_to, reason, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [$id, $actor['id'], null, $reason, 'waiting', $now, $now]);
    return support_request_for($actor, $id);
}

function support_list_requests(array $actor): array
{
    if ($actor['role'] === 'admin') {
        return q('SELECT r.*, u.name AS client_name FROM selix_support_requests r JOIN selix_users u ON u.id = r.user_id ORDER BY r.updated_at DESC')->fetchAll();
    }
    if ($actor['role'] === 'commercial') {
        return q("SELECT r.*, u.name AS client_name FROM selix_support_requests r JOIN selix_users u ON u.id = r.user_id WHERE r.status = 'waiting' OR r.assigned_to = ? ORDER BY r.updated_at DESC", [$actor['id']])->fetchAll();
    }
    if ($actor['role'] === 'user') {
        return q('SELECT id, reason, status, assigned_to, created_at, updated_at FROM selix_support_requests WHERE user_id = ? ORDER BY updated_at DESC', [$actor['id']])->fetchAll();
    }
    throw new HttpError(403, 'Accès refusé.');
}

/** Une seule personne peut prendre en charge une demande. */
function support_claim_request(array $actor, string $id): array
{
    if (!in_array($actor['role'], ['commercial', 'admin'], true)) throw new HttpError(403, 'Compte personnel requis.');
    $update = q("UPDATE selix_support_requests SET assigned_to = ?, status = 'active', updated_at = ? WHERE id = ? AND status = 'waiting' AND assigned_to IS NULL", [$actor['id'], now_ms(), $id]);
    if ($update->rowCount() !== 1) throw new HttpError(409, 'Demande déjà prise en charge ou indisponible.');
    return support_request_for($actor, $id);
}

function support_messages(array $actor, string $id): array
{
    support_request_for($actor, $id);
    $rows = q('SELECT m.id, m.sender_id, m.sender_role, m.text, m.property_ids, m.created_at, a.audio_id FROM selix_support_messages m LEFT JOIN selix_support_audio a ON a.message_id = m.id WHERE m.request_id = ? ORDER BY m.created_at, m.id', [$id])->fetchAll();
    foreach ($rows as &$row) $row['property_ids'] = json_decode($row['property_ids'] ?: '[]', true) ?: [];
    return $rows;
}

/** Historique texte : les URI audio locales ne sont pas accessibles au personnel. */
function support_chat_history(array $actor, string $id): array
{
    $request = support_request_for($actor, $id);
    $raw = q('SELECT data FROM selix_docs WHERE user_id = ? AND kind = ?', [$request['user_id'], 'chat'])->fetchColumn();
    $messages = $raw ? json_decode((string) $raw, true) : [];
    if (!is_array($messages)) $messages = [];
    $history = [];
    // Ancien comportement : foreach (array_slice($messages, -100) as $message)
    foreach ($messages as $message) {
        if (!is_array($message)) continue;
        $history[] = [
            'role' => ($message['role'] ?? '') === 'assistant' ? 'assistant' : 'user',
            'text' => mb_substr((string) ($message['text'] ?? ''), 0, 2000),
            'propertyIds' => is_array($message['propertyIds'] ?? null) ? array_values(array_filter($message['propertyIds'], 'is_string')) : [],
            'audioId' => is_string($message['audioId'] ?? null) ? $message['audioId'] : null,
            'at' => (int) ($message['at'] ?? 0),
        ];
    }
    // Ancien comportement : seul l'historique IA était retourné ; les demandes précédentes étaient absentes.
    // return $history;
    $previous = q(
        'SELECT m.id, m.request_id, m.sender_role, m.text, m.property_ids, m.created_at, a.audio_id
         FROM selix_support_messages m
         JOIN selix_support_requests r ON r.id = m.request_id
         LEFT JOIN selix_support_audio a ON a.message_id = m.id
         WHERE r.user_id = ? AND r.id <> ? AND r.status = ?
         ORDER BY m.created_at, m.id',
        [$request['user_id'], $id, 'closed']
    )->fetchAll();
    $firstByRequest = [];
    $matchedHistory = [];
    foreach ($previous as $message) {
        $requestId = (string) $message['request_id'];
        $isFirst = !isset($firstByRequest[$requestId]);
        $firstByRequest[$requestId] = true;
        $text = (string) $message['text'];
        $at = (int) $message['created_at'];
        $duplicate = false;
        // Le premier message peut aussi avoir été sauvegardé dans l'historique IA.
        if ($isFirst && $message['sender_role'] === 'user' && trim($text) !== '') {
            foreach ($history as $index => $item) {
                if (!isset($matchedHistory[$index]) && $item['role'] === 'user'
                    && trim($item['text']) === trim($text) && $item['at'] > 0
                    && abs($item['at'] - $at) <= 120000) {
                    $matchedHistory[$index] = true;
                    $duplicate = true;
                    break;
                }
            }
        }
        if ($duplicate) continue;
        $propertyIds = json_decode($message['property_ids'] ?: '[]', true);
        $history[] = [
            'id' => (string) $message['id'],
            'role' => $message['sender_role'] === 'user' ? 'user' : 'assistant',
            'text' => $text,
            'audioId' => $message['audio_id'] ?: null,
            'propertyIds' => is_array($propertyIds) ? array_values(array_filter($propertyIds, 'is_string')) : [],
            'at' => $at,
        ];
    }
    usort($history, static fn(array $a, array $b): int => $a['at'] <=> $b['at']);
    return $history;
}

/** Seul le commercial assigné peut consulter ou modifier les critères de recherche. */
function support_profile(array $actor, string $id, ?array $changes = null): array
{
    $request = support_request_for($actor, $id);
    if (!in_array($actor['role'], ['admin', 'commercial'], true) || $request['assigned_to'] !== $actor['id'] || $request['status'] !== 'active') {
        throw new HttpError(403, 'Une prise en charge active est requise.');
    }
    $pdo = db();
    if ($changes !== null) $pdo->beginTransaction();
    try {
        $sql = 'SELECT data FROM selix_docs WHERE user_id = ? AND kind = ?';
        if ($changes !== null && $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql') $sql .= ' FOR UPDATE';
        $raw = q($sql, [$request['user_id'], 'profile'])->fetchColumn();
        $profile = $raw ? json_decode((string) $raw) : new stdClass();
        $values = is_object($profile) ? get_object_vars($profile) : [];
        if ($changes !== null) {
            $patch = chat_normalize_criteria($changes);
            unset($patch['nearMe']);
            if (!$patch) throw new HttpError(400, 'Aucun critère valide.');
            $values = chat_merge_criteria($values, $patch);
            q('REPLACE INTO selix_docs (user_id, kind, data) VALUES (?, ?, ?)', [
                $request['user_id'], 'profile', json_encode($values, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);
            // Les critères du commercial priment : l'ancienne recherche de l'assistant ne doit plus les masquer dans le Matching.
            chat_save_context($request['user_id'], chat_empty_context());
            $pdo->commit();
        }
        return $values;
    } catch (Throwable $error) {
        if ($changes !== null && $pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function support_close_request(array $actor, string $id): array
{
    $request = support_request_for($actor, $id);
    if (!in_array($actor['role'], ['admin', 'commercial'], true) || $request['assigned_to'] !== $actor['id'] || $request['status'] !== 'active') {
        throw new HttpError(403, 'Une prise en charge active est requise.');
    }
    q("UPDATE selix_support_requests SET status = 'closed', updated_at = ? WHERE id = ? AND assigned_to = ? AND status = 'active'", [now_ms(), $id, $actor['id']]);
    return support_request_for($actor, $id);
}

function support_add_message(array $actor, string $id, string $text, array $propertyIds, ?string $audioId = null): array
{
    $request = support_request_for($actor, $id);
    if ($request['status'] === 'closed') throw new HttpError(409, 'Cette demande est clôturée.');
    if (in_array($actor['role'], ['commercial', 'admin'], true) && ($request['status'] !== 'active' || $request['assigned_to'] !== $actor['id'])) {
        throw new HttpError(409, 'Prenez en charge la demande.');
    }
    $text = trim($text);
    if (mb_strlen($text) > 2000 || count($propertyIds) > 3 || ($text === '' && !$propertyIds && !$audioId)) throw new HttpError(400, 'Message invalide.');
    if ($audioId && ($actor['role'] !== 'user' || !q('SELECT 1 FROM selix_audio WHERE id = ? AND user_id = ?', [$audioId, $actor['id']])->fetchColumn())) throw new HttpError(403, 'Audio indisponible.');
    if ($actor['role'] === 'user' && $propertyIds) throw new HttpError(403, 'Action réservée au commercial.');
    foreach ($propertyIds as $propertyId) {
        if (!is_string($propertyId)) throw new HttpError(400, 'Annonce indisponible.');
        $property = find_live_property($propertyId);
        if (!$property || ($property['status'] ?? '') !== 'disponible') throw new HttpError(400, 'Annonce indisponible.');
    }
    $now = now_ms();
    $messageId = new_id('sm');
    q('INSERT INTO selix_support_messages (id, request_id, sender_id, sender_role, text, property_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [$messageId, $id, $actor['id'], $actor['role'], $text, json_encode(array_values(array_unique($propertyIds)), JSON_THROW_ON_ERROR), $now]);
    if ($audioId) q('INSERT INTO selix_support_audio (message_id, audio_id) VALUES (?, ?)', [$messageId, $audioId]);
    q('UPDATE selix_support_requests SET updated_at = ? WHERE id = ?', [$now, $id]);
    return support_messages($actor, $id);
}
