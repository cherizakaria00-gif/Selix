<?php
/**
 * Transport HTTP des appels à Claude, avec un budget de temps global.
 *
 * Le SDK n'applique lui-même aucun délai : sans ce transport, un appel lent (et ses relances)
 * dure plus longtemps que la passerelle de l'hébergeur, qui répond alors 504 en HTML.
 */

declare(strict_types=1);

use GuzzleHttp\Client as GuzzleClient;
use GuzzleHttp\Exception\ConnectException;
use Psr\Http\Client\ClientInterface;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;

/** Durée maximale de tous les appels à Claude d'une même requête /chat, relances comprises : sous 30 s, coupure la plus basse signalée sur App Platform. */
const CLAUDE_BUDGET_SECONDS = 27.0;
/** Durée maximale d'un premier essai : au-delà, il est considéré comme bloqué et relancé (voir chat_ask()). */
const CLAUDE_ATTEMPT_SECONDS = 11.0;

final class DeadlineHttpClient implements ClientInterface
{
    private float $deadline;
    /** Vrai dès qu'un appel de cette requête s'est bloqué : le suivant ne reprend pas le risque. */
    public bool $stalled = false;

    public function __construct(
        float $budget = CLAUDE_BUDGET_SECONDS,
        /** Durée maximale du prochain essai ; null = tout le temps restant. */
        public ?float $attempt = CLAUDE_ATTEMPT_SECONDS,
        private GuzzleClient $http = new GuzzleClient(),
    ) {
        $this->deadline = microtime(true) + $budget;
    }

    public function sendRequest(RequestInterface $request): ResponseInterface
    {
        $remaining = $this->deadline - microtime(true);
        if ($remaining < 1) throw new ConnectException('Budget de temps Claude épuisé.', $request);
        $response = $this->http->send($request, [
            'timeout' => min($this->attempt ?? $remaining, $remaining),
            'connect_timeout' => min(5, $remaining),
            'http_errors' => false,
            'allow_redirects' => false,
        ]);
        // Le SDK attend la durée demandée par l'API, même longue : au-delà de 2 s, il garde son délai court.
        foreach (['retry-after' => 2, 'retry-after-ms' => 2000] as $header => $max) {
            $value = $response->getHeaderLine($header);
            if ($value !== '' && (!is_numeric($value) || (float) $value > $max)) $response = $response->withoutHeader($header);
        }
        return $response;
    }
}
