# Kevmag Central

Serveur qui conserve les données de chaque Kevmag vendu à une entreprise, avec un tableau de bord pour le fournisseur.

- **Un magasin = un compte.** L'accueil montre les noms des magasins (BIBWA, PLAZA, CCT…). Chaque magasin s'ouvre sur son **stock réel**, ses **mouvements** (ventes, usine, transferts, échanges, acomptes) et ses **ventes**, par jour ou par période. Ses données sont séparées de celles des autres.
- **Plusieurs magasins pour une entreprise** : créez un compte par magasin et mettez le même nom dans « Entreprise » ; ils sont regroupés à l'accueil.
- **Transferts à confirmer** : entre magasins de la même « Entreprise », un envoi de BIBWA vers PLAZA apparaît dans le Kevmag de PLAZA. PLAZA vérifie les quantités et touche « Confirmer la réception » : son stock augmente et BIBWA voit que c'est reçu. Le magasin de destination doit porter le même nom que dans Kevmag Central (majuscules et accents sans importance). Les transferts enregistrés avant la connexion au serveur ne sont pas concernés.
- **Direct et hors ligne.** Les appareils d'un même magasin se mettent à jour en direct ; sans internet, les envois restent sur l'appareil et partent au retour du réseau, sans être comptés deux fois.
- **Tableau de bord** (`/admin/`) : créer un magasin et lui envoyer ses accès, date de fin d'abonnement, suspension, nombre d'appareils, consultation et export des données, journal.
- **Rien ne se perd** : un élément supprimé dans Kevmag reste visible (barré) sur le serveur ; une sauvegarde complète par jour, les 30 dernières sont gardées.

## Essayer sur un ordinateur
Node.js 22.13 ou plus récent, sans rien d'autre à installer :

```
cd central
node serveur.js
```
Le mot de passe administrateur s'affiche **une seule fois** au premier démarrage. Ouvrez ensuite http://localhost:8080/admin/.

## Mettre en ligne
Il faut un petit serveur (VPS) sous Ubuntu, et un nom de domaine (ex. `central.votre-domaine.com`) dont l'enregistrement **A** mène à l'adresse IP du serveur. Les ports 80 et 443 doivent être ouverts. Connecté au serveur, une seule commande :

```bash
curl -fsSL https://raw.githubusercontent.com/kevconcept/Kevmag/main/central/installer.sh -o installer.sh && sudo bash installer.sh central.votre-domaine.com
```

Le script installe Docker si besoin, vérifie le nom de domaine, lance Kevmag Central, obtient le certificat **https** et affiche le mot de passe administrateur. Changez-le dans « Sauvegardes et sécurité ». Mise à jour : relancez `sudo bash installer.sh` (les données sont gardées). Les fichiers sont dans `/opt/kevmag/central` : c'est là que se lancent les commandes `docker compose` ci-dessous.

Autre hébergeur : il doit offrir un **disque permanent** (sinon les données disparaissent à chaque redémarrage). N'y lancez qu'un seul exemplaire du serveur.

| Variable | Rôle | Par défaut |
|---|---|---|
| `PORT` | port d'écoute | `8080` |
| `DOSSIER` | dossier des données | `central/donnees` |
| `ADMIN_MOT_DE_PASSE` | mot de passe du premier démarrage | créé au hasard |
| `PROXY` | `1` si le serveur est derrière un proxy HTTPS (Caddy, Nginx…) | non |
| `TZ` | fuseau horaire des chiffres | `Africa/Kinshasa` |

## Vendre Kevmag à une entreprise
1. **+ Nouveau magasin** → nom, e-mail (un différent par magasin), téléphone, fin d'abonnement.
2. **Envoyer sur WhatsApp** : le lien ouvre Kevmag avec l'adresse du serveur et l'e-mail déjà remplis.
3. L'entreprise entre son mot de passe et touche « Activer et récupérer les données du compte ». Ses reçus portent son nom ; elle complète RCCM, Id. Nat., logo et photo dans Réglages.

Un magasin qui a déjà des données dans Kevmag choisit « Activer – cet appareil a les bonnes données ». S'il était sur Firebase, il touche d'abord « Déconnecter cet appareil » (les données restent sur l'appareil).

Abonnement suspendu ou expiré : la synchronisation s'arrête, mais l'entreprise peut continuer à vendre ; tout est envoyé après la réactivation.

## Sauvegardes
Les sauvegardes automatiques sont sur le même disque que les données : **téléchargez-en une régulièrement** et gardez-la ailleurs. Elle contient les données de toutes les entreprises.

Restaurer : arrêtez le serveur, supprimez `central.db-wal` et `central.db-shm`, remplacez `central.db` par la sauvegarde, redémarrez. Avec Docker :
```
docker compose stop central
docker compose run --rm --no-deps -v "$PWD:/copie:ro" central sh -c "rm -f /donnees/central.db-wal /donnees/central.db-shm && cp /copie/SAUVEGARDE.db /donnees/central.db"
docker compose start central
```
Un seul magasin : « Toutes les données » → « Exporter les données » donne un fichier que Kevmag sait restaurer (Réglages → Restaurer une sauvegarde).

Mot de passe administrateur perdu : `docker compose exec central node serveur.js --nouveau-mot-de-passe`.

## Tests
`npm test`
