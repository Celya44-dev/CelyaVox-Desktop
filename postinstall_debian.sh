#!/bin/bash
# postinstall.sh - Script post-installation pour le .deb

## postinstall: create a small wrapper that execs the real binary with flags
## Support both packages so dev and prod can co-exist: CelyaVox and CelyaVox-dev

# NOTE: Ce script s'exécute en tant que root, donc $HOME = /root
# Les fichiers de configuration utilisateur seront créés par l'application 
# au premier lancement, pas par le paquet d'installation

echo "✅ [postinstall] Installation de CelyaVox réussie"
echo ""

# ------------------------------------------------------------
# Casques USB (HID Téléphonie) : accès /dev/hidraw* pour l'utilisateur connecté
# Nécessaire pour le décroché/raccroché au casque (WebHID).
# Jabra 0b0e, Poly/Plantronics 047f, EPOS/Sennheiser 1395, Yealink 6993
# ------------------------------------------------------------
UDEV_RULES="/etc/udev/rules.d/70-celyavox-headsets.rules"
mkdir -p /etc/udev/rules.d
cat > "$UDEV_RULES" << 'EOF'
# CelyaVox - accès aux casques USB (HID Téléphonie) pour le décroché/raccroché
KERNEL=="hidraw*", ATTRS{idVendor}=="0b0e", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="047f", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="1395", TAG+="uaccess"
KERNEL=="hidraw*", ATTRS{idVendor}=="6993", TAG+="uaccess"
EOF
chmod 644 "$UDEV_RULES" || true
if command -v udevadm >/dev/null 2>&1; then
    udevadm control --reload-rules || true
    udevadm trigger --subsystem-match=hidraw || true
fi
echo "🎧 [postinstall] Règle udev des casques installée: $UDEV_RULES"

# ------------------------------------------------------------
# Démarrage automatique pour tous les utilisateurs (/etc/xdg/autostart)
# Un utilisateur peut le désactiver depuis son environnement de bureau
# (cela crée ~/.config/autostart/<nom>.desktop avec Hidden=true, qui prime).
# ------------------------------------------------------------
install_autostart() {
    local pkg="$1" dir="$2" exe="$3" name="$4"
    [ -d "$dir" ] || return 0
    mkdir -p /etc/xdg/autostart
    cat > "/etc/xdg/autostart/${pkg}.desktop" << EOF
[Desktop Entry]
Type=Application
Name=${name}
Comment=Démarrage automatique de ${name}
Exec=${dir}/${exe}
Icon=${exe}
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
    chmod 644 "/etc/xdg/autostart/${pkg}.desktop" || true
    echo "🚀 [postinstall] Démarrage automatique activé pour tous les utilisateurs: /etc/xdg/autostart/${pkg}.desktop"
}

case "${DPKG_MAINTSCRIPT_PACKAGE:-}" in
    celyavox)     install_autostart celyavox     /opt/CelyaVox     celyavox     "CelyaVox" ;;
    celyavox-dev) install_autostart celyavox-dev /opt/CelyaVox-dev celyavox-dev "CelyaVox Dev" ;;
    *)
        install_autostart celyavox     /opt/CelyaVox     celyavox     "CelyaVox"
        install_autostart celyavox-dev /opt/CelyaVox-dev celyavox-dev "CelyaVox Dev"
        ;;
esac

# Names of executables we expect to expose inside each installation dir
NAMES=("celyavox" "celyavox-dev")

for NAME in "${NAMES[@]}"; do
    TARGET_DIR=""
    for d in /opt/*; do
        [ -d "$d" ] || continue
        base=$(basename "$d")
        lower=$(echo "$base" | tr '[:upper:]' '[:lower:]')
        if [[ "$lower" == *"$NAME"* ]]; then
            TARGET_DIR="$d"
            break
        fi
    done

    # If we found a matching dir, create wrapper there
    if [ -n "$TARGET_DIR" ]; then
        TARGET_BIN="$TARGET_DIR/$NAME"
        TARGET_BIN_REAL="$TARGET_DIR/$NAME.bin"

        mkdir -p "$TARGET_DIR"

        if [ -f "$TARGET_BIN" ] && [ ! -f "$TARGET_BIN_REAL" ]; then
            mv "$TARGET_BIN" "$TARGET_BIN_REAL" || true
        fi

        cat > "$TARGET_BIN" << EOF
#!/bin/bash
exec "$TARGET_BIN_REAL" --no-sandbox --disable-dev-shm-usage "\$@"
EOF

        if [ -f "$TARGET_BIN" ]; then
            chmod +x "$TARGET_BIN" || true
        fi
    fi
done
