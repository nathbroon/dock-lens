#!/bin/sh
# Stamp a build id onto every asset URL so no browser can serve a stale mix.
V="$1"; [ -z "$V" ] && { echo "usage: ./bump.sh b5"; exit 1; }
sed -i -E "s/\?v=b[0-9]+//g; s#(href=\"css/app\.css)\"#\1?v=$V\"#; s#(src=\"js/app\.js)\"#\1?v=$V\"#; s#(src=\"vendor/3Dmol-min\.js)\"#\1?v=$V\"#; s#(src=\"coi-serviceworker\.js)\"#\1?v=$V\"#" index.html
sed -i -E "s/>b[0-9]+</>$V</; s/Build b[0-9]+ /Build $V /" index.html
sed -i -E "s#(from '\./(chem|prep|dock|viewer)\.js)(\?v=b[0-9]+)?'#\1?v=$V'#g" js/*.js
echo "stamped $V"
