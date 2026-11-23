#!/bin/bash

# Delete the link to the binary
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/usr/bin/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

# Louditude: the AppArmor profile after-install.tpl put in place
if [ -f '/etc/apparmor.d/${executable}' ]; then
    if hash apparmor_parser 2>/dev/null && [ -e /sys/kernel/security/apparmor ]; then
        apparmor_parser --remove '/etc/apparmor.d/${executable}' || true
    fi
    rm -f '/etc/apparmor.d/${executable}'
fi
