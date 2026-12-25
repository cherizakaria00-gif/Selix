<?php
/** Transcription vocale via ElevenLabs Scribe v3 (darija, français, arabe) ; route PHP authentifiée POST /transcribe. */

declare(strict_types=1);


const TRANSCRIPTION_VOCAB_PROMPT = <<<'TXT'
Transcris en darija marocaine, en alphabet arabe si l'audio est en darija, Garde les mots français tels qu’ils sont prononcés. Ne traduis pas et n’ajoute aucun mot.
Moroccan real-estate search vocabulary: دار، شقة، فيلا، ستوديو، رياض، appartement، villa، studio، riad، بيت، بيوت، غرفة، غرف، chambre، chambres، كراء، للبيع، للكراء، شراء، location، achat، à louer، à vendre، المدينة، الحي، الثمن، الميزانية، درهم، مليون، مفروشة، jardin، garage، terrasse، meublé، parking، derham، Selix، Casablanca، Marrakech، Rabat، loyer، dirhams، dar، chqa، karra, نكري, نشري,
بغيت، كنقلب على، خاصني، عافاك قلب ليا على،
ورّيني، عطيني، زيد ورّيني، شي عرض، هاد العرض، هاد الدار،
هاد الشقة، هاد الفيلا، عجبني، عجباتني، زوين، مناسبة ليا،
بغيتها، ناخدها، موافق، متافق، إييه، آه، واخا، صافي،
بغيت نزورها، نحدد موعد، عيطو ليا، تاصلوا بيا،
ما عجباتنيش، ما بغيتهاش، ما مناسبانيش، ماشي هادي،
لا، لا شكرا، ماشي دابا، قلب ليا على شي حاجة أخرى
Transcris uniquement les paroles audibles .Si l’audio est silencieux ou ne contient pas de parole, renvoie une chaîne vide. N’invente rien. 
Transcris fidèlement l’audio en darija marocaine. Si un mot semble mal reconnu ou n’a pas de sens dans le contexte, utilise le contexte pour trouver le mot probablement prononcé. Ne traduis pas et ne reformule pas.
TXT;

// Liste séparée utilisée pour repérer une sortie qui ne serait qu'un écho de vocabulaire.
const TRANSCRIPTION_VOCAB_TERMS = 'دار شقة فيلا ستوديو رياض appartement villa studio riad بيت بيوت غرفة غرف chambre chambres كراء للبيع للكراء شراء location achat ville quartier prix budget dirham dirhams مليون meublée jardin garage terrasse parking Casablanca Marrakech Rabat loyer dar chqa karra';

use GuzzleHttp\Client;
use GuzzleHttp\Exception\GuzzleException;

// Helper Gemini uniquement, conservé car il est utilisé par l'ancienne intégration commentée plus bas.

function transcription_custom_vocabulary(): array
{
    $marker = 'Moroccan real-estate search vocabulary:';
    $start = strpos(TRANSCRIPTION_VOCAB_PROMPT, $marker);
    if ($start === false) return [];

    $context = substr(TRANSCRIPTION_VOCAB_PROMPT, $start + strlen($marker));
    $context = preg_split('/\bTranscris uniquement\b/u', $context, 2)[0] ?? $context;
    $terms = preg_split('/[,;\r\n]+/u', $context, -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $terms = array_map(static fn(string $term): string => trim($term), $terms);
    return array_values(array_unique(array_filter($terms, static fn(string $term): bool => $term !== '')));
}



// Ancienne intégration Gemini, conservée en commentaire (remplacée par ElevenLabs Scribe v3).

// function handle_transcription(array $user): array
// {
//     $key = (string) (getenv('GEMINI_API_KEY') ?: config('gemini_api_key'));
//     if ($key === '') throw new HttpError(503, 'Gemini transcription is not configured. Set GEMINI_API_KEY on the server.');

//     rate_limit('transcribe:' . $user['id'], 30, 3600);
//     $file = $_FILES['audio'] ?? null;
//     if (!is_array($file)) throw new HttpError(400, 'Audio file is missing.');
//     if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
//         $error = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);
//         if (in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
//             throw new HttpError(413, 'Audio recording is too large.');
//         }
//         throw new HttpError(400, 'The audio file was not received correctly.');
//     }

//     $size = (int) ($file['size'] ?? 0);
//     if ($size <= 0) throw new HttpError(400, 'The audio recording is empty.');
//     if ($size > 25 * 1024 * 1024) throw new HttpError(413, 'Audio recording is too large (25 MB maximum).');

//     $path = (string) ($file['tmp_name'] ?? '');
//     if ($path === '' || !is_uploaded_file($path)) throw new HttpError(400, 'Invalid audio file.');
//     $extension = strtolower(pathinfo((string) ($file['name'] ?? ''), PATHINFO_EXTENSION));
//     $allowed = ['flac', 'm4a', 'mp3', 'mp4', 'mpeg', 'mpga', 'ogg', 'wav', 'webm'];
//     if (!in_array($extension, $allowed, true)) throw new HttpError(415, 'Audio format is not supported.');

//     $handle = fopen($path, 'rb');
//     if ($handle === false) throw new HttpError(400, 'Could not read the audio recording.');

//     $uploadedFileName = null;
//     $client = null;
//     try {
//         $client = new Client(['connect_timeout' => 10, 'timeout' => 120]);
//         $audioBytes = stream_get_contents($handle);
//         if ($audioBytes === false || strlen($audioBytes) !== $size) {
//             throw new HttpError(400, 'Could not read the audio recording.');
//         }

//         $mimeTypes = [
//             'flac' => 'audio/flac', 'm4a' => 'audio/mp4', 'mp3' => 'audio/mp3',
//             'mp4' => 'audio/mp4', 'mpeg' => 'audio/mpeg', 'mpga' => 'audio/mpeg',
//             'ogg' => 'audio/ogg', 'wav' => 'audio/wav', 'webm' => 'audio/webm',
//         ];
//         $mimeType = $mimeTypes[$extension];

//         // Gemini Files API: upload the recording, then reference its URI in the transcription request.
//         $uploadStart = $client->post('https://generativelanguage.googleapis.com/upload/v1beta/files', [
//             'headers' => [
//                 'x-goog-api-key' => $key,
//                 'X-Goog-Upload-Protocol' => 'resumable',
//                 'X-Goog-Upload-Command' => 'start',
//                 'X-Goog-Upload-Header-Content-Length' => (string) $size,
//                 'X-Goog-Upload-Header-Content-Type' => $mimeType,
//                 'Content-Type' => 'application/json',
//             ],
//             'json' => ['file' => ['display_name' => 'selix-recording-' . bin2hex(random_bytes(6))]],
//         ]);
//         $uploadUrl = $uploadStart->getHeaderLine('x-goog-upload-url');
//         if ($uploadUrl === '') throw new HttpError(502, 'Gemini did not return an audio upload URL.');

//         $uploadResponse = $client->post($uploadUrl, [
//             'headers' => [
//                 'Content-Length' => (string) $size,
//                 'X-Goog-Upload-Offset' => '0',
//                 'X-Goog-Upload-Command' => 'upload, finalize',
//             ],
//             'body' => $audioBytes,
//         ]);
//         $uploaded = json_decode((string) $uploadResponse->getBody(), true);
//         $fileUri = (string) ($uploaded['file']['uri'] ?? '');
//         $uploadedFileName = (string) ($uploaded['file']['name'] ?? '');
//         if ($fileUri === '' || $uploadedFileName === '') throw new HttpError(502, 'Gemini did not confirm the audio upload.');

//         $response = $client->post('https://generativelanguage.googleapis.com/v1beta/interactions', [
//             'headers' => ['x-goog-api-key' => $key, 'Accept' => 'application/json'],
//             'json' => [
//                 'model' => 'gemini-3.5-transcribe',
//                 'input' => [['type' => 'audio', 'uri' => $fileUri, 'mime_type' => $mimeType]],
//                 'generation_config' => [
//                     'transcription_config' => ['custom_vocabulary' => transcription_custom_vocabulary()],
//                 ],
//             ],
//         ]);
//         $data = json_decode((string) $response->getBody(), true);
//         $textParts = [];
//         foreach (($data['steps'] ?? []) as $step) {
//             if (($step['type'] ?? '') !== 'model_output') continue;
//             foreach (($step['content'] ?? []) as $part) {
//                 if (($part['type'] ?? '') === 'text' && isset($part['text'])) $textParts[] = (string) $part['text'];
//             }
//         }
//         $text = trim(implode("\n", $textParts));
//         // Une réponse vide est normale quand l'enregistrement ne contient aucune parole.
//         if ($text === '') return ['text' => ''];

//         // Nouveau filtre : compare aussi les échos partiels et les listes isolées de mots-clés.
//         $normalize = static fn(string $value): string => mb_strtolower(
//             trim((string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $value)),
//         );
//         $normalizedText = $normalize($text);
//         $normalizedPrompt = $normalize(TRANSCRIPTION_VOCAB_PROMPT);
//         if ($normalizedText === $normalizedPrompt) {
//             return ['text' => ''];
//         }
//         $textWords = preg_split('/\s+/u', $normalizedText, -1, PREG_SPLIT_NO_EMPTY) ?: [];
//         $promptWords = preg_split('/\s+/u', $normalizedPrompt, -1, PREG_SPLIT_NO_EMPTY) ?: [];
//         $promptWordSet = array_fill_keys($promptWords, true);
//         $promptWordMatches = count(array_filter(
//             $textWords,
//             static fn(string $word): bool => isset($promptWordSet[$word]),
//         ));
//         if (count($textWords) >= 10 && $promptWordMatches / count($textWords) >= 0.9) {
//             return ['text' => ''];
//         }

//         $vocabularyWords = preg_split('/\s+/u', $normalize(TRANSCRIPTION_VOCAB_TERMS), -1, PREG_SPLIT_NO_EMPTY) ?: [];
//         $vocabularyWordSet = array_fill_keys($vocabularyWords, true);
//         $vocabularyOnlyMatches = count(array_filter(
//             $textWords,
//             static fn(string $word): bool => isset($vocabularyWordSet[$word]),
//         ));
//         if (count($textWords) >= 5 && $vocabularyOnlyMatches === count($textWords)) {
//             return ['text' => ''];
//         }
//         return ['text' => $text];
//     } catch (GuzzleException $error) {
//         error_log('Selix Gemini transcription: ' . $error->getMessage());
//         throw new HttpError(502, 'Gemini could not transcribe this recording. Check GEMINI_API_KEY, model access, and available quota.');
//     } finally {
//         // Uploaded recordings are temporary; delete them after transcription.
//         if ($client instanceof Client && is_string($uploadedFileName) && preg_match('#^files/[A-Za-z0-9_-]+$#', $uploadedFileName)) {
//             try {
//                 $client->delete('https://generativelanguage.googleapis.com/v1beta/' . $uploadedFileName, [
//                     'headers' => ['x-goog-api-key' => $key],
//                 ]);
//             } catch (GuzzleException $cleanupError) {
//                 error_log('Selix Gemini temporary audio cleanup: ' . $cleanupError->getMessage());
//             }
//         }
//         // Guzzle peut déjà avoir fermé le flux après l'envoi.
//         if (is_resource($handle)) {
//             fclose($handle);
//         }
//     }
// }

const SCRIBE_URL = 'https://api.elevenlabs.io/v1/speech-to-text';

/**
 * Noms propres et termes que Scribe déforme sans aide (« Maarif » → « Marif »). Ne pas y mettre de mots
 * courants (شقة, chambre…) : ils sont déjà reconnus et poussent le modèle à inventer une recherche
 * immobilière sur un audio peu clair. Limites de l'API : 50 caractères et 5 mots par terme.
 */
const SCRIBE_KEYTERMS = [
    'Selix', 'Maarif', 'Gauthier', 'Bourgogne', 'Racine', 'Anfa', 'CIL', 'Ain Diab', 'Ain Sebaa', 'Sidi Maarouf',
    'Californie', 'Oasis', 'Habous', 'Bouskoura', 'Dar Bouazza', 'Mohammedia', 'Témara', 'Guéliz', 'Agdal', 'Hay Riad',
    'المعاريف', 'غوتيه', 'بوركون', 'راسين', 'أنفا', 'عين الدياب', 'عين السبع', 'سيدي معروف',
    'كاليفورنيا', 'الوازيس', 'الحبوس', 'بوسكورة', 'دار بوعزة', 'المحمدية', 'تمارة', 'كليز', 'أكدال', 'حي الرياض',
    'ستوديو', 'نكري', 'جوج بيوت',
];

/** Clé lue uniquement côté serveur : environnement, puis config, puis selix.env (lancement local sans Docker). */
function elevenlabs_api_key(): string
{
    $key = trim((string) (getenv('ELEVENLABS_API_KEY') ?: config('elevenlabs_api_key')));
    $file = dirname(__DIR__) . '/selix.env';
    if ($key === '' && is_file($file)
        && preg_match('/^\s*ELEVENLABS_API_KEY\s*=[ \t]*(.*)$/m', (string) file_get_contents($file), $m)) {
        $key = trim($m[1], " \t\r\"'");
    }
    return $key;
}

/** Envoie l'audio à Scribe v3 et renvoie le texte ('' si aucune parole). Les erreurs ne révèlent ni la clé ni la réponse amont. */
function scribe_transcribe(#[\SensitiveParameter] string $key, string $audio, string $filename, string $mime): string
{
    // Arabe (dont darija) en langue principale, français en secondaire : les deux sont transcrits sans traduction.
    // Horodatage, locuteurs et bruits ne servent pas à l'app.
    $fields = [
        ['model_id', 'scribe_v3'], ['language_code', 'ara'], ['secondary_language_codes', 'fra'],
        ['timestamps_granularity', 'none'], ['tag_audio_events', 'false'], ['diarize', 'false'],
    ];
    foreach (SCRIBE_KEYTERMS as $term) $fields[] = ['keyterms', $term];
    $multipart = array_map(static fn(array $f): array => ['name' => $f[0], 'contents' => $f[1]], $fields);
    $multipart[] = ['name' => 'file', 'contents' => $audio, 'filename' => $filename, 'headers' => ['Content-Type' => $mime]];

    @set_time_limit(150);
    $client = new Client(['connect_timeout' => 5, 'timeout' => 60, 'http_errors' => false]);
    $url = config('elevenlabs_stt_url') ?: SCRIBE_URL; // Remplaçable pour les tests.
    $startedAt = microtime(true);
    try {
        $request = static fn() => $client->post($url, ['headers' => ['xi-api-key' => $key], 'multipart' => $multipart]);
        $response = $request();
        // Limite de débit ou service saturé : une seule nouvelle tentative.
        if (in_array($response->getStatusCode(), [429, 503], true)) {
            usleep(700_000);
            $response = $request();
        }
        $status = $response->getStatusCode();
        $data = json_decode((string) $response->getBody(), true);
    } catch (GuzzleException $error) {
        $elapsed = round(microtime(true) - $startedAt, 1);
        error_log('Selix Scribe transport (' . $elapsed . 's): ' . $error->getMessage());
        if (preg_match('/timed?\s*out|timeout/i', $error->getMessage())) {
            throw new HttpError(504, 'Transcription timed out. Please try again.');
        }
        throw new HttpError(502, 'Transcription service is unreachable. Please try again.');
    }

    if ($status !== 200) {
        $code = is_string($data['detail']['code'] ?? null) ? $data['detail']['code'] : 'unknown';
        // Enregistrement trop court pour contenir de la parole : même résultat qu'un silence.
        if ($status === 400 && $code === 'audio_too_short') return '';
        error_log("Selix Scribe error: HTTP $status, code $code");
        if ($status === 400 && in_array($code, ['invalid_audio', 'invalid_audio_format', 'invalid_file_type'], true)) {
            throw new HttpError(415, 'The audio recording could not be read.');
        }
        if ($status === 429) throw new HttpError(503, 'Transcription service is busy. Please try again.');
        throw new HttpError(502, 'Transcription failed. Check the server log.');
    }
    if (!is_string($data['text'] ?? null)) throw new HttpError(502, 'Transcription service returned an invalid response.');

    error_log(sprintf('Selix Scribe: %.2fs, %d Ko', microtime(true) - $startedAt, intdiv(strlen($audio), 1024)));
    // Scribe entoure parfois le texte de marques de direction invisibles.
    return trim((string) preg_replace('/[\x{200E}\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', '', $data['text']));
}

/** Conserve un message vocal pour pouvoir le réécouter dans la conversation. */
function save_conversation_audio(string $userId, string $mime, string $bytes): string
{
    $audioId = new_id('audio');
    $stmt = db()->prepare('INSERT INTO selix_audio (id, user_id, mime, content, created_at) VALUES (?, ?, ?, ?, ?)');
    $stmt->bindValue(1, $audioId);
    $stmt->bindValue(2, $userId);
    $stmt->bindValue(3, $mime);
    $stmt->bindValue(4, $bytes, PDO::PARAM_LOB);
    $stmt->bindValue(5, now_ms());
    $stmt->execute();
    return $audioId;
}

function handle_transcription(array $user): array
{
    $key = elevenlabs_api_key();
    if ($key === '') throw new HttpError(503, 'Transcription is not configured. Set ELEVENLABS_API_KEY on the server.');

    rate_limit('transcribe:' . $user['id'], 30, 3600);
    $file = $_FILES['audio'] ?? null;
    if (!is_array($file)) throw new HttpError(400, 'Audio file is missing.');
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        $error = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);
        if (in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
            throw new HttpError(413, 'Audio recording is too large.');
        }
        throw new HttpError(400, 'The audio file was not received correctly.');
    }

    $size = (int) ($file['size'] ?? 0);
    if ($size <= 0) throw new HttpError(400, 'The audio recording is empty.');
    if ($size > 25 * 1024 * 1024) throw new HttpError(413, 'Audio recording is too large (25 MB maximum).');

    $path = (string) ($file['tmp_name'] ?? '');
    if ($path === '' || !is_uploaded_file($path)) throw new HttpError(400, 'Invalid audio file.');
    $filename = basename((string) ($file['name'] ?? 'recording.ogg'));
    $extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
    $mimeTypes = [
        'flac' => 'audio/flac', 'm4a' => 'audio/mp4', 'mp3' => 'audio/mpeg',
        'mp4' => 'audio/mp4', 'mpeg' => 'audio/mpeg', 'mpga' => 'audio/mpeg',
        'ogg' => 'audio/ogg', 'wav' => 'audio/wav', 'webm' => 'audio/webm',
    ];
    if (!isset($mimeTypes[$extension])) throw new HttpError(415, 'Audio format is not supported.');

    $audio = file_get_contents($path);
    if ($audio === false) throw new HttpError(400, 'Could not read the audio recording.');

    $text = scribe_transcribe($key, $audio, $filename, $mimeTypes[$extension]);
    $out = ['text' => $text];
    // store=1 : conserve l'enregistrement dans la même requête, pour que l'app n'envoie pas deux fois le fichier.
    if (($_POST['store'] ?? '') === '1' && ($user['role'] ?? '') === 'user' && $extension !== 'flac' && $size <= 10 * 1024 * 1024) {
        $out['audioId'] = save_conversation_audio((string) $user['id'], $mimeTypes[$extension], $audio);
    }
    return $out;
}
