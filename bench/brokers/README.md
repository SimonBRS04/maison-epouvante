# Banc brokers — Kafka vs RabbitMQ

> En cours de rédaction : les scénarios, les hypothèses de départ et les limites arrivent avec les prochaines étapes du banc (J4).

## Lancer le banc

```bash
npm run bench:brokers -- --rapide     # développement : 1 répétition, volumes réduits, résultat dans results-dev/
npm run bench:brokers -- --officiel   # lancement officiel, sur le PC de démo : résultat dans results/
```

Seul prérequis : Docker Desktop lancé. Le banc démarre et supprime lui-même ses conteneurs (`infra/brokers/compose.yml`), même en cas d'erreur. Un lancement complet dure environ un quart d'heure.

## Protocole des mesures

Un broker à la fois : le banc démarre Kafka, fait toutes ses mesures, le supprime, puis fait de même avec RabbitMQ. Chaque mesure est répétée 5 fois après un tour d'échauffement non compté (1 fois sans échauffement avec `--rapide`) ; le résultat garde la médiane, le minimum et le maximum des répétitions. Le banc passe par les adaptateurs du POC, en mode par défaut (`secure: false`).

| Mesure                         | Comment                                                                                                                                                                                       | `--rapide`      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `memoire_repos`                | `docker stats`, 10 s après le démarrage du broker, sans aucun client                                                                                                                          | identique       |
| `latence_p50`, `latence_p95`   | 1 000 messages publiés à 100 messages/s ; latence = heure de réception moins `envoyeA` ; médiane et p95 de chaque répétition                                                                  | 200 messages    |
| `debit_envoi`                  | 100 000 messages publiés au plus vite, 1 000 envois au plus en attente d'accusé ; nombre de messages / durée de l'envoi                                                                       | 10 000 messages |
| `debit_bout_en_bout`           | Les mêmes messages, jusqu'à la réception du dernier par un consommateur unique                                                                                                                | idem            |
| `memoire_charge`, `cpu_charge` | Pendant le test de débit. Mémoire : la plus haute des valeurs `docker stats` relevées en continu. CPU : temps CPU consommé par le conteneur (compteurs du cgroup) divisé par la durée du test | idem            |
| `demarrage`                    | `docker stop`, puis chronomètre de `docker start` au premier message accepté par le broker (un port ouvert ne suffit pas)                                                                     | identique       |

Choix à connaître pour lire les chiffres :

- **Pas de traitement simulé dans les mesures** : l'attente `(seq % 3) × 10 ms` du protocole sert aux scénarios d'ordre. Dans une mesure de latence à 100 messages/s, elle occuperait le consommateur à 100 % et mesurerait sa file d'attente, pas le broker.
- **Un seul consommateur**, qui traite un message à la fois : c'est le réglage du POC pour les deux brokers. Le débit de bout en bout de RabbitMQ est donc limité par l'aller-retour d'accusé de chaque message (prefetch à 1, voir plus bas).
- **CPU en % d'un cœur** : il peut dépasser 100 %, chaque broker disposant de 2 cœurs (`cpus: "2"`).
- **CPU de Kafka variable d'une répétition à l'autre** : son test de débit ne dure qu'environ 2 s, et une JVM consomme du CPU par à-coups (ramasse-miettes, compilation). Le minimum et le maximum du résultat le montrent : c'est une observation, pas une erreur de mesure.
- **Mémoire en Mo** (10^6 octets) : `docker stats` affiche des Mio, que le banc convertit.
- **Un topic et un groupe neufs** pour chaque mesure : aucun message d'une mesure précédente ne fausse la suivante.
- Une mesure qui échoue n'arrête pas le banc : sa valeur vaut `null` et l'erreur est notée dans `erreurs`.

## Réglages exacts de chaque mode

Le banc passe par les adaptateurs de `services/shared/messaging` : ce sont leurs réglages qui sont mesurés, pas ceux par défaut des bibliothèques.

### RabbitMQ (`amqplib`)

| Réglage                 | Mode par défaut                          | Mode `secure: true`                 |
| ----------------------- | ---------------------------------------- | ----------------------------------- |
| Messages                | non persistants (`deliveryMode: 1`)      | persistants (`deliveryMode: 2`)     |
| Confirmation du broker  | aucune, `publish` n'attend que le réseau | `publish` attend l'accusé (confirm) |
| Prefetch (consommateur) | **1**                                    | **1**                               |
| Files                   | classiques, durables                     | classiques, durables                |

**Prefetch à 1** : RabbitMQ n'envoie au consommateur qu'un message non acquitté à la fois, et le stock reste dans le broker au lieu de remplir la mémoire du service. Contrepartie : un aller-retour d'accusé par message, donc un débit de bout en bout plus bas qu'avec un prefetch plus large. Ce n'est pas la valeur par défaut de RabbitMQ (sans limite) : c'est celle du POC, donc celle qu'on mesure.

### Kafka (`@confluentinc/kafka-javascript`, `librdkafka` 2.16)

| Réglage                      | Mode par défaut                              | Mode `secure: true`         |
| ---------------------------- | -------------------------------------------- | --------------------------- |
| Producteur                   | non idempotent                               | **idempotent**              |
| Accusé du broker (`acks`)    | `-1` (tous les réplicas), `publish` l'attend | `-1`, `publish` l'attend    |
| Enregistrement des positions | automatique, toutes les 5 s                  | automatique, toutes les 5 s |
| Topic                        | 3 partitions, 1 réplica (un seul nœud)       | 3 partitions, 1 réplica     |
| Traitement                   | un message à la fois par consommateur        | un message à la fois        |

**Différence avec RabbitMQ en mode par défaut** : le `publish` Kafka attend l'accusé du broker, celui de RabbitMQ non. C'est le comportement par défaut de chaque client, donc ce qu'on mesure : le débit d'envoi de Kafka en mode par défaut inclut cette attente.
