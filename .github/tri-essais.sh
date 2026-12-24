#!/usr/bin/env bash
# Quels essais jouer pour cette version ? (appelé par .github/workflows/tests.yml, étape « Ce qui a changé »)
#   bash .github/tri-essais.sh [version de comparaison]
# Écrit « site=oui|non », « maquette=oui|non » et l'empreinte des fichiers de chacun (cle_site, cle_maquette).
# On compare le contenu, pas les noms : mêmes fichiers qu'avant = mêmes résultats, rien à rejouer.
# Ce qui ne compte pas est listé ici ; tout autre fichier, même nouveau, fait jouer les essais (prudence). Sans version
# de comparaison connue, tout est joué.
set -euo pipefail
AVANT="${1:-}"

# guides, vidéos et méthodes : sans effet sur le site
SANS_EFFET='^[0-9a-f]+ (video|\.claude)/|\.md$'
# l'ancienne maquette ne lit rien dans site/ (le site, lui, lit js/ : ses essais suivent donc la maquette)
SANS_EFFET_MAQUETTE="$SANS_EFFET|^[0-9a-f]+ site/"

empreinte() {
  git -c core.quotepath=off ls-tree -r --format='%(objectname) %(path)' "$1" | { grep -Ev "$2" || true; } | sha256sum | cut -d' ' -f1
}
change() {
  if [ -n "$AVANT" ] && git cat-file -e "$AVANT^{commit}" 2>/dev/null && [ "$(empreinte "$AVANT" "$1")" = "$(empreinte HEAD "$1")" ]; then
    echo non
  else
    echo oui
  fi
}

echo "site=$(change "$SANS_EFFET")"
echo "maquette=$(change "$SANS_EFFET_MAQUETTE")"
echo "cle_site=$(empreinte HEAD "$SANS_EFFET")"
echo "cle_maquette=$(empreinte HEAD "$SANS_EFFET_MAQUETTE")"
