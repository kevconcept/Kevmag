#!/usr/bin/env bash
# Installe ou met à jour Kevmag Central sur un serveur Ubuntu / Debian.
#   sudo bash installer.sh central.votre-domaine.com
# Relancer la même commande met à jour le serveur ; les données sont gardées.
set -euo pipefail
DOMAINE="${1:-}"; DEPOT="https://github.com/kevconcept/Kevmag.git"; BRANCHE="${BRANCHE:-main}"; DOSSIER="${DOSSIER:-/opt/kevmag}"
stop(){ echo; echo "❌ $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || stop "Lancez la commande avec sudo."
[ -n "$DOMAINE" ] || { [ -f "$DOSSIER/central/.env" ] && DOMAINE="$(sed -n 's/^DOMAINE=//p' "$DOSSIER/central/.env")"; }
[[ "$DOMAINE" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || stop "Indiquez le nom de domaine, sans https:// — exemple : sudo bash installer.sh central.votre-domaine.com"

echo "▶ 1/4 Programmes nécessaires"
command -v git >/dev/null && command -v curl >/dev/null || { apt-get update -q; apt-get install -yq git curl ca-certificates; }
docker compose version >/dev/null 2>&1 || curl -fsSL https://get.docker.com | sh

echo "▶ 2/4 Nom de domaine"
IP_DOMAINE="$(getent ahostsv4 "$DOMAINE" | awk 'NR==1{print $1}' || true)"; IP_SERVEUR="$(curl -4fsS --max-time 10 https://api.ipify.org || true)"
[ -n "$IP_DOMAINE" ] || stop "$DOMAINE ne mène nulle part. Chez votre vendeur de domaine, créez un enregistrement A vers ${IP_SERVEUR:-l’adresse IP de ce serveur}, attendez quelques minutes, puis relancez."
[ -z "$IP_SERVEUR" ] || [ "$IP_DOMAINE" = "$IP_SERVEUR" ] || stop "$DOMAINE mène à $IP_DOMAINE, mais ce serveur est $IP_SERVEUR. Corrigez l’enregistrement A, puis relancez."

echo "▶ 3/4 Kevmag Central"
if [ -d "$DOSSIER/.git" ]; then git -C "$DOSSIER" fetch -q --depth 1 origin "$BRANCHE"; git -C "$DOSSIER" checkout -q -B "$BRANCHE" FETCH_HEAD
else git clone -q --depth 1 -b "$BRANCHE" "$DEPOT" "$DOSSIER"; fi
cd "$DOSSIER/central"; AUTRES="$(grep -v '^DOMAINE=' .env 2>/dev/null || true)"   # vos autres réglages sont gardés
touch .env; chmod 600 .env; printf 'DOMAINE=%s\n%s' "$DOMAINE" "${AUTRES:+$AUTRES$'\n'}" > .env
docker compose up -d --build

echo "▶ 4/4 Vérification (jusqu’à 2 minutes)"
for _ in $(seq 40); do curl -fsS --max-time 5 "https://$DOMAINE/api/etat" 2>/dev/null | grep kevmag-central >/dev/null && OK=1 && break; sleep 3; done
MDP="$(docker compose logs --no-log-prefix central 2>/dev/null | sed -n 's/.*affiché une seule fois) : //p' | tail -1 || true)"
# Affiché seulement s'il est encore valable (pas après que vous l'avez changé)
[ -z "$MDP" ] || printf %s "$MDP" | docker compose exec -T central node -e '
  const { DatabaseSync } = require("node:sqlite"), { verifier } = require("./base.js");
  const r = new DatabaseSync("/donnees/central.db", { readOnly: true }).prepare("SELECT valeur FROM reglages WHERE cle=?").get("admin");
  verifier(require("fs").readFileSync(0, "utf8"), r && r.valeur).then(ok => process.exit(ok ? 0 : 1));' 2>/dev/null || MDP=""
echo
[ -z "$MDP" ] || echo "Mot de passe administrateur : $MDP   (changez-le dans « Sauvegardes et sécurité »)"
[ "${OK:-}" = 1 ] || stop "Le serveur est lancé mais https://$DOMAINE ne répond pas. Ouvrez les ports 80 et 443 chez votre hébergeur, puis relancez. Détails : cd $DOSSIER/central && docker compose logs caddy"
echo "✅ Kevmag Central est en ligne : https://$DOMAINE/admin/"
