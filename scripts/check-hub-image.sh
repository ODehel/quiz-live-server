#!/bin/sh
# Essaie l'image du hub telle qu'on la livre : avec compose.yaml, un .env et un volume neufs, puis tout est supprimé.
# Usage : sh scripts/check-hub-image.sh <étiquette> ; l'image ghcr.io/odehel/quiz-live-server:<étiquette> est déjà construite ici.
set -eu

export HUB_VERSION="$1"
image="ghcr.io/odehel/quiz-live-server:$HUB_VERSION"
root=$(cd "$(dirname "$0")/.." && pwd)
place=$(mktemp -d)
compose() { docker compose --project-name hub-image-check --project-directory "$place" --file "$place/compose.yaml" "$@"; }
clean_up() {
    code=$?
    [ "$code" = 0 ] || compose logs || true
    compose down --volumes || true
    rm -rf "$place"
    exit "$code"
}
trap clean_up EXIT

fail() {
    echo "Image refusée : $1" >&2
    exit 1
}
hub() { curl --silent --fail --insecure --retry 20 --retry-delay 1 --retry-all-errors "https://localhost:3000$1"; }
certificate() { openssl s_client -connect localhost:3000 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256; }

cp "$root/compose.yaml" "$place/"
# Mots de passe d'essai : le modèle du .env, ses valeurs à changer remplacées.
sed -e 's/^JWT_SECRET=$/JWT_SECRET=only-for-the-check-of-the-hub-image/' -e 's/<a_changer>/Check-Only-Passw0rd!/' "$root/.env.example" >"$place/.env"
echo 'SERVER_BASE_URL=https://localhost:3000' >>"$place/.env"

content=$(docker run --rm --entrypoint ls "$image" -A /app | tr '\n' ' ')
[ "$content" = "node_modules package.json src " ] || fail "/app contient « $content »"
tests=$(docker run --rm --entrypoint find "$image" /app/src -name '*.test.ts' -o -name test-support)
[ -z "$tests" ] || fail "l'image embarque des tests : $tests"

compose run --rm hub /app/src/seed.ts || fail "le seed a échoué"
compose up --detach
health=$(hub /api/v1/health) || fail "le hub ne répond pas"
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$root/package.json")
case "$health" in
    *"\"version\":\"$version\""*) ;;
    *) fail "/health ne dit pas la version $version : $health" ;;
esac

# Les buzzers retiennent l'empreinte du certificat : un conteneur remplacé doit présenter le même.
before=$(certificate)
compose stop
code=$(docker inspect --format '{{.State.ExitCode}}' "$(compose ps --all --quiet hub)")
[ "$code" != 137 ] || fail "le hub n'obéit pas à l'arrêt, Docker l'a tué"
compose down
compose up --detach
hub /api/v1/health >/dev/null || fail "le hub ne répond pas après son remplacement"
[ -n "$before" ] && [ "$(certificate)" = "$before" ] || fail "le certificat a changé avec le conteneur"

echo "Image acceptée : $image, version $version."
