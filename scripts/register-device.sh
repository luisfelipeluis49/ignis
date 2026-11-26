#!/usr/bin/env bash
# Operator script (D-061): a room device's serial and secret, at assembly. DATABASE_URL as for
# create-company.sh. Prints, once, the secret to write to the device and the single-use pairing
# code for the company's admin; the database keeps only their hashes. Keep the output out of logs.
#   DATABASE_URL=... scripts/register-device.sh --serial IGN-ROOM-0001
# For a registered device (after an admin removed it): --new-code makes a new pairing code and
# keeps the secret; --new-secret replaces both. Either ends its pairing and tokens.
set -euo pipefail
exec "$(dirname "$0")/create-company.sh" register-device "$@"
