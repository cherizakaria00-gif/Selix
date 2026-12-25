<?php
declare(strict_types=1);

function chat_empty_context(): array
{
    return ['version' => 1, 'mode' => 'chat', 'temporaryCriteria' => [], 'lastQuestion' => null, 'forceNextProfileEdit' => false];
}

function chat_criteria_schema(): array
{
    $strings = ['type' => 'array', 'items' => ['type' => 'string']];
    return [
        'type' => 'object',
        'properties' => [
            'transaction' => ['anyOf' => [
                ['type' => 'string', 'enum' => ['location', 'achat']],
                ['type' => 'null'],
            ]],
            'cities' => $strings, 'districts' => $strings, 'mustHave' => $strings, 'removeMustHave' => $strings,
            'types' => ['type' => 'array', 'items' => ['type' => 'string', 'enum' => PROPERTY_TYPES]],
            'budgetMin' => ['anyOf' => [['type' => 'number'], ['type' => 'null']]],
            'budgetMax' => ['anyOf' => [['type' => 'number'], ['type' => 'null']]],
            'bedroomsMin' => ['anyOf' => [['type' => 'integer'], ['type' => 'null']]],
            'nearMe' => ['type' => 'boolean'],
        ],
        // Obligatoires : un champ facultatif est parfois oublié par le modèle.
        'required' => ['transaction', 'cities', 'districts', 'mustHave', 'removeMustHave', 'types', 'budgetMin', 'budgetMax', 'bedroomsMin', 'nearMe'],
        'additionalProperties' => false,
    ];
}

function chat_normalize_criteria(mixed $input): array
{
    if (!is_array($input)) return [];
    $criteria = [];
    if (array_key_exists('transaction', $input) && in_array($input['transaction'], [null, 'achat', 'location'], true)) {
        $criteria['transaction'] = $input['transaction'];
    }
    foreach (['cities', 'districts', 'types', 'mustHave', 'removeMustHave'] as $field) {
        if (!isset($input[$field]) || !is_array($input[$field])) continue;
        $values = array_filter($input[$field], static fn($value): bool => is_string($value) && trim($value) !== '');
        $values = array_map(static fn(string $value): string => mb_substr(trim($value), 0, 120), $values);
        if ($field === 'types') $values = array_intersect($values, PROPERTY_TYPES);
        $criteria[$field] = array_slice(array_values(array_unique($values)), 0, 30);
    }
    foreach (['budgetMin', 'budgetMax', 'bedroomsMin'] as $field) {
        if (!array_key_exists($field, $input)) continue;
        if ($input[$field] === null) $criteria[$field] = null;
        elseif (is_numeric($input[$field]) && is_finite((float) $input[$field]) && (float) $input[$field] >= 0) {
            $criteria[$field] = $field === 'bedroomsMin' ? (int) $input[$field] : (float) $input[$field];
        }
    }
    if (isset($input['nearMe']) && is_bool($input['nearMe'])) $criteria['nearMe'] = $input['nearMe'];
    return $criteria;
}

/** Clé de comparaison d'un lieu : « Maarif », « maârif » et « MAÂRIF » sont identiques. */
function chat_location_key(string $name): string
{
    $name = strtr(mb_strtolower(trim($name)), [
        'à' => 'a', 'â' => 'a', 'ä' => 'a', 'á' => 'a', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
        'î' => 'i', 'ï' => 'i', 'í' => 'i', 'ô' => 'o', 'ö' => 'o', 'ó' => 'o', 'û' => 'u', 'ü' => 'u', 'ù' => 'u', 'ú' => 'u', 'ç' => 'c',
    ]);
    return (string) preg_replace('/[^\p{L}\p{N}]+/u', '', $name);
}

/**
 * Ramène villes et quartiers à l'orthographe du catalogue : le Matching de l'app compare les noms à l'identique.
 * Un quartier classé par erreur parmi les villes (ou l'inverse) est replacé dans le bon champ.
 */
function chat_canonical_locations(array $criteria): array
{
    if (empty($criteria['cities']) && empty($criteria['districts'])) return $criteria;
    $known = ['cities' => [], 'districts' => []];
    foreach (q('SELECT data FROM selix_properties')->fetchAll(PDO::FETCH_COLUMN) as $json) {
        $property = json_decode((string) $json, true);
        foreach (['cities' => 'city', 'districts' => 'district'] as $field => $source) {
            $name = trim((string) ($property[$source] ?? ''));
            if ($name !== '') $known[$field][chat_location_key($name)] = $name;
        }
    }
    $sorted = ['cities' => [], 'districts' => []];
    foreach (['cities' => 'districts', 'districts' => 'cities'] as $field => $other) {
        foreach ($criteria[$field] ?? [] as $name) {
            $key = chat_location_key($name);
            if (!isset($known[$field][$key]) && isset($known[$other][$key])) $sorted[$other][] = $known[$other][$key];
            else $sorted[$field][] = $known[$field][$key] ?? $name;
        }
    }
    foreach ($sorted as $field => $names) {
        if ($names) $criteria[$field] = array_values(array_unique($names));
        // Tout a été déplacé vers l'autre champ : [] signifierait « supprimer ce filtre ».
        elseif (!empty($criteria[$field])) unset($criteria[$field]);
    }
    return $criteria;
}

/** Prix réalistes en dirhams : un montant annoncé en dehors de ces bornes est à faire confirmer. */
const CHAT_PRICE_RANGES = ['achat' => [100_000, 30_000_000], 'location' => [500, 60_000]];

function chat_price_is_plausible(float $amount, ?string $transaction): bool
{
    foreach ($transaction ? [$transaction] : array_keys(CHAT_PRICE_RANGES) as $kind) {
        [$min, $max] = CHAT_PRICE_RANGES[$kind];
        if ($amount >= $min && $amount <= $max) return true;
    }
    return false;
}

/**
 * Convertit en dirhams un budget donné tel que prononcé. Au Maroc, « 90 millions » sans unité désigne
 * le plus souvent des centimes (900 000 DH) et le rial vaut 5 centimes de dirham.
 * L'unité n'est jamais supposée : un montant en millions sans unité, ou inhabituel même avec son unité,
 * n'est pas appliqué et « confirm » liste ses lectures en dirhams, à faire confirmer au client.
 * $accepted : montants en dirhams déjà soumis au client ; ils s'appliquent tels quels, sans reposer la question.
 */
function chat_resolve_budget(array $criteria, string $unit, ?string $transaction, array $accepted = []): array
{
    $spoken = array_filter(array_intersect_key($criteria, ['budgetMin' => 1, 'budgetMax' => 1]), static fn($v): bool => $v !== null && $v > 0);
    if (!$spoken) return ['criteria' => $criteria, 'confirm' => []];
    $inDirhams = static fn(int $divisor): array => array_map(static fn($v): float => (float) $v / $divisor, $spoken);
    $main = (float) max($spoken);
    $isAccepted = static fn(int $d): bool => in_array($main / $d, array_map('floatval', $accepted), true);
    if ($unit === 'non_precisee') {
        $divisors = $main >= 1_000_000 ? [100, 1] : [1];
        $known = array_values(array_filter($divisors, $isAccepted));
        if (count($known) === 1) return ['criteria' => array_replace($criteria, $inDirhams($known[0])), 'confirm' => []];
        $plausible = array_values(array_filter($divisors, static fn(int $d): bool => chat_price_is_plausible($main / $d, $transaction)));
        if ($main >= 1_000_000 || !$plausible) {
            unset($criteria['budgetMin'], $criteria['budgetMax']);
            return ['criteria' => $criteria, 'confirm' => array_map($inDirhams, $plausible ?: $divisors)];
        }
    }
    $divisor = ['centimes' => 100, 'rials' => 20][$unit] ?? 1;
    if (!chat_price_is_plausible($main / $divisor, $transaction) && !$isAccepted($divisor)) {
        unset($criteria['budgetMin'], $criteria['budgetMax']);
        return ['criteria' => $criteria, 'confirm' => [$inDirhams($divisor)]];
    }
    return ['criteria' => array_replace($criteria, $inDirhams($divisor)), 'confirm' => []];
}

/** Montants déjà soumis au client : ceux de la dernière question et le budget de la recherche en cours. */
function chat_accepted_budgets(array $context): array
{
    $amounts = array_intersect_key($context['temporaryCriteria'] ?? [], ['budgetMin' => 1, 'budgetMax' => 1]);
    foreach ($context['lastQuestion']['montantsProposes'] ?? [] as $proposed) $amounts = array_merge(array_values($amounts), array_values((array) $proposed));
    return array_values(array_filter($amounts, 'is_numeric'));
}

/** Sépare les équipements demandés : ceux que des annonces renseignent, et ceux qu'aucune ne mentionne. */
function chat_split_features(array $wanted): array
{
    $known = [];
    foreach ($wanted ? q('SELECT data FROM selix_properties')->fetchAll(PDO::FETCH_COLUMN) : [] as $json) {
        foreach (json_decode((string) $json, true)['features'] ?? [] as $feature) $known[chat_location_key((string) $feature)] = $feature;
    }
    $split = ['known' => [], 'unknown' => []];
    foreach ($wanted as $feature) {
        $key = chat_location_key($feature);
        if (isset($known[$key])) $split['known'][] = $known[$key];
        else $split['unknown'][] = $feature;
    }
    return $split;
}

/** Fusionne uniquement les champs exprimés ; aucune préférence enregistrée n'est ajoutée à une exploration. */
function chat_merge_criteria(array $base, array $patch): array
{
    if (array_key_exists('cities', $patch) && !array_key_exists('districts', $patch)) unset($base['districts']);
    // Mêmes règles que matchingProfile() dans app/src/services/ai.ts.
    $hasBudget = isset($patch['budgetMin']) || isset($patch['budgetMax']);
    // Un budget d'achat n'a pas de sens pour une location, et inversement.
    if (!empty($patch['transaction']) && !empty($base['transaction']) && $patch['transaction'] !== $base['transaction']) {
        unset($base['budgetMin'], $base['budgetMax']);
    } elseif ($hasBudget) {
        // Une nouvelle borne qui contredit l'ancienne la remplace.
        $min = $patch['budgetMin'] ?? $base['budgetMin'] ?? null;
        $max = $patch['budgetMax'] ?? $base['budgetMax'] ?? null;
        if ($min !== null && $max !== null && $min > $max) unset($base['budgetMin'], $base['budgetMax']);
    }
    // Studio, bureau et terrain : l'ancien nombre de chambres ne s'applique plus.
    if (!empty($patch['types']) && !isset($patch['bedroomsMin']) && !array_diff($patch['types'], ['studio', 'bureau', 'terrain'])) {
        unset($base['bedroomsMin']);
    }
    foreach ($patch as $field => $value) {
        if ($field === 'removeMustHave') continue;
        if ($value === null) unset($base[$field]);
        elseif ($field === 'mustHave' && $value) $base[$field] = array_values(array_unique(array_merge($base[$field] ?? [], $value)));
        else $base[$field] = $value;
    }
    if (!empty($patch['removeMustHave'])) {
        $base['mustHave'] = array_values(array_diff($base['mustHave'] ?? [], $patch['removeMustHave']));
    }
    return $base;
}

/** Dans une recherche temporaire, un nouveau lieu remplace l'ancien couple ville/quartier. */
function chat_merge_temporary_criteria(array $base, array $patch): array
{
    $normalize = static function (array $values): array {
        $values = array_map(static fn(string $value): string => mb_strtolower(trim($value)), $values);
        sort($values);
        return $values;
    };
    // « N'importe quelle ville » efface aussi le quartier.
    if (($patch['cities'] ?? null) === [] && empty($patch['districts'])) $patch['districts'] = [];
    $locationChanged = false;
    foreach (['cities', 'districts'] as $field) {
        if (!empty($patch[$field]) && $normalize($patch[$field]) !== $normalize($base[$field] ?? [])) {
            $locationChanged = true;
        }
    }
    if ($locationChanged) {
        unset($base['cities'], $base['districts']);
    } elseif (isset($patch['cities']) && !isset($patch['districts']) && isset($base['districts'])) {
        $patch['districts'] = $base['districts'];
    }
    return chat_merge_criteria($base, $patch);
}

function chat_load_context(string $userId): array
{
    $raw = q('SELECT data FROM selix_docs WHERE user_id = ? AND kind = ?', [$userId, 'chat_context'])->fetchColumn();
    $stored = $raw ? json_decode((string) $raw, true) : null;
    if (!is_array($stored)) return chat_empty_context();
    $context = array_replace(chat_empty_context(), $stored);
    if (!in_array($context['mode'], ['chat', 'general_search', 'profile_edit'], true)) return chat_empty_context();
    $context['temporaryCriteria'] = chat_normalize_criteria($context['temporaryCriteria']);
    return $context;
}

function chat_save_context(string $userId, array $context): void
{
    q('REPLACE INTO selix_docs (user_id, kind, data) VALUES (?, ?, ?)', [
        $userId, 'chat_context', json_encode($context, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);
}

function chat_context_response(array $context): array
{
    $context['temporaryCriteria'] = (object) $context['temporaryCriteria'];
    return $context;
}

/** Le bouton existant change immédiatement la destination, même avant le prochain message. */
function chat_begin_profile_edit(string $userId): array
{
    $context = chat_empty_context();
    $context['mode'] = 'profile_edit';
    $context['forceNextProfileEdit'] = true;
    chat_save_context($userId, $context);
    return chat_context_response($context);
}

/** Séparation effective : la destination d'une réponse courte appartient à la question précédente. */
function chat_resolve_turn(array $context, array $classification): array
{
    $category = $classification['category'] ?? 'CONTINUATION';
    if (!in_array($category, ['GENERAL_SEARCH', 'PROFILE_UPDATE', 'CONTINUATION'], true)) $category = 'CONTINUATION';
    $patch = chat_normalize_criteria($classification['criteria'] ?? []);
    $explicitProfileUpdate = ($classification['explicitProfileUpdate'] ?? false) === true;

    if (!empty($context['forceNextProfileEdit'])) {
        $category = 'PROFILE_UPDATE';
    } elseif ($explicitProfileUpdate) {
        $category = 'PROFILE_UPDATE';
    } elseif ($category === 'PROFILE_UPDATE' && $context['mode'] !== 'profile_edit') {
        // Une préférence simplement mentionnée dans une exploration n'est jamais permanente.
        $category = $context['mode'] === 'general_search' ? 'CONTINUATION' : 'GENERAL_SEARCH';
    }

    $currentTypes = $context['temporaryCriteria']['types'] ?? [];
    $requestedTypes = $patch['types'] ?? [];
    if ($category === 'CONTINUATION' && $context['mode'] === 'general_search'
        && $currentTypes && $requestedTypes && array_diff($requestedTypes, $currentTypes)) {
        $category = 'GENERAL_SEARCH';
    }

    if ($category === 'GENERAL_SEARCH') {
        $context['mode'] = 'general_search';
        $context['temporaryCriteria'] = chat_merge_criteria([], $patch);
        $context['lastQuestion'] = null;
    } elseif ($category === 'PROFILE_UPDATE') {
        $context['mode'] = 'profile_edit';
        $context['temporaryCriteria'] = [];
        $context['lastQuestion'] = null;
    } else {
        $target = $context['lastQuestion']['target'] ?? $context['mode'];
        if (in_array($target, ['chat', 'general_search', 'profile_edit'], true)) $context['mode'] = $target;
        if ($context['mode'] === 'chat' && $patch) $context['mode'] = 'general_search';
        if ($context['mode'] === 'general_search') {
            $context['temporaryCriteria'] = chat_merge_temporary_criteria($context['temporaryCriteria'], $patch);
        }
    }
    $context['lastCategory'] = $category;
    $profilePatch = $patch;
    unset($profilePatch['nearMe']);
    return [
        'category' => $category,
        'context' => $context,
        'criteria' => $context['mode'] === 'general_search' ? $context['temporaryCriteria'] : [],
        'profilePatch' => $profilePatch,
        'allowProfileUpdate' => $context['mode'] === 'profile_edit' && count($profilePatch) > 0,
    ];
}

/** Point unique d'écriture du profil depuis le chat, après résolution de la destination. */
function chat_commit_turn(string $userId, array $turn, string $reply, string $questionField, array $budgetToConfirm = []): array
{
    $context = $turn['context'];
    $context['forceNextProfileEdit'] = false;
    $context['lastQuestion'] = $questionField === 'none' ? null : [
        'text' => mb_substr($reply, 0, 2000), 'target' => $context['mode'], 'field' => $questionField,
    ] + ($budgetToConfirm ? ['montantsProposes' => $budgetToConfirm] : []);
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $updatedProfile = null;
        if ($turn['allowProfileUpdate']) {
            // Relire le profil ici conserve les apprentissages des swipes survenus pendant l'appel LLM.
            $sql = 'SELECT data FROM selix_docs WHERE user_id = ? AND kind = ?';
            if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql') $sql .= ' FOR UPDATE';
            $raw = q($sql, [$userId, 'profile'])->fetchColumn();
            $profile = $raw ? json_decode((string) $raw) : new stdClass();
            $updatedProfile = chat_merge_criteria(is_object($profile) ? get_object_vars($profile) : [], $turn['profilePatch']);
            q('REPLACE INTO selix_docs (user_id, kind, data) VALUES (?, ?, ?)', [
                $userId, 'profile', json_encode($updatedProfile, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);
        }
        chat_save_context($userId, $context);
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
    return ['conversationContext' => chat_context_response($context), 'profile' => $updatedProfile];
}
