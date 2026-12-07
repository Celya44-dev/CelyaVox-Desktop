#!/bin/bash
# postremove_debian.sh - Script post-désinstallation des paquets Linux (.deb et .rpm)
#
# dpkg : $1 = remove | purge | upgrade | ...
# rpm  : $1 = nombre de versions restantes (0 = désinstallation, 1+ = mise à jour)
# Lors d'une mise à jour, rien n'est supprimé : la nouvelle version réinstalle ses
# fichiers.

case "$1" in
    remove|purge|0) ;;
    *) exit 0 ;;
esac

remove_package_files() {
    local pkg="$1" dir="$2" exe="$3"
    # Démarrage automatique (créé par postinstall_debian.sh)
    rm -f "/etc/xdg/autostart/$pkg.desktop"
    # Binaire renommé par postinstall_debian.sh (non suivi par dpkg)
    rm -f "$dir/$exe.bin"
    rmdir "$dir" 2>/dev/null || true
    echo "🧹 [postremove] $pkg : démarrage automatique et fichiers résiduels supprimés"
}

case "${DPKG_MAINTSCRIPT_PACKAGE:-}" in
    celyavox)     remove_package_files celyavox     /opt/CelyaVox     celyavox ;;
    celyavox-dev) remove_package_files celyavox-dev /opt/CelyaVox-dev celyavox-dev ;;
    *)
        [ -e /opt/CelyaVox/celyavox ]         || remove_package_files celyavox     /opt/CelyaVox     celyavox
        [ -e /opt/CelyaVox-dev/celyavox-dev ] || remove_package_files celyavox-dev /opt/CelyaVox-dev celyavox-dev
        ;;
esac

# Règle udev des casques : uniquement si plus aucune édition n'est installée
if [ ! -e /opt/CelyaVox/celyavox ] && [ ! -e /opt/CelyaVox-dev/celyavox-dev ]; then
    rm -f /etc/udev/rules.d/70-celyavox-headsets.rules
    if command -v udevadm >/dev/null 2>&1; then
        udevadm control --reload-rules || true
    fi
fi

exit 0
