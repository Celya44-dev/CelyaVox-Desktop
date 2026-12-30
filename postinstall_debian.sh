#!/bin/bash
# postinstall_debian.sh - Script post-installation des paquets Linux (.deb et .rpm)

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
    cat > "/etc/xdg/autostart/$pkg.desktop" << EOF
[Desktop Entry]
Type=Application
Name=$name
Comment=Démarrage automatique de $name
Exec=$dir/$exe
Icon=$exe
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
    chmod 644 "/etc/xdg/autostart/$pkg.desktop" || true
    echo "🚀 [postinstall] Démarrage automatique activé pour tous les utilisateurs: /etc/xdg/autostart/$pkg.desktop"
}

case "${DPKG_MAINTSCRIPT_PACKAGE:-}" in
    celyavox)     install_autostart celyavox     /opt/CelyaVox     celyavox     "CelyaVox" ;;
    celyavox-dev) install_autostart celyavox-dev /opt/CelyaVox-dev celyavox-dev "CelyaVox Dev" ;;
    *)
        install_autostart celyavox     /opt/CelyaVox     celyavox     "CelyaVox"
        install_autostart celyavox-dev /opt/CelyaVox-dev celyavox-dev "CelyaVox Dev"
        ;;
esac

# ------------------------------------------------------------
# Lanceur : le binaire Electron est renommé <exe>.bin et remplacé par un script
# qui ajoute --no-sandbox --disable-dev-shm-usage --ozone-platform=x11
# (X11/XWayland forcé : sous Wayland natif, l'application plante).
# Exécutables : /opt/CelyaVox/celyavox et /opt/CelyaVox-dev/celyavox-dev
# (linux.executableName fixé par scripts/prebuild.js).
# À chaque installation ou mise à jour, le paquet réinstalle le vrai binaire à la
# place du script : il faut donc TOUJOURS le déplacer vers .bin (sinon le lanceur
# continuerait d'exécuter l'ancien binaire).
# ------------------------------------------------------------
install_wrapper() {
    dir="$1"
    exe="$2"
    bin="$dir/$exe"
    [ -f "$bin" ] || return 0
    # Déjà un script (lanceur) : ne pas l'écraser sur le vrai binaire
    if [ "$(head -c 2 "$bin" 2>/dev/null)" != "#!" ]; then
        mv -f "$bin" "$bin.bin" || return 0
    fi
    cat > "$bin" << WRAPPER
#!/bin/sh
exec "$bin.bin" --no-sandbox --disable-dev-shm-usage --ozone-platform=x11 "\$@"
WRAPPER
    chmod 755 "$bin" || true
    echo "✅ [postinstall] Lanceur installé: $bin → $bin.bin"
}

install_wrapper /opt/CelyaVox     celyavox
install_wrapper /opt/CelyaVox-dev celyavox-dev

# Anciennes versions dev : l'exécutable s'appelait /opt/CelyaVox-dev/celyavox
if [ -e /opt/CelyaVox-dev/celyavox-dev ]; then
    rm -f /opt/CelyaVox-dev/celyavox.bin
fi
