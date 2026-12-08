#!/bin/bash
# Copyright 2025-2026 The ThunderID Authors
# SPDX-License-Identifier: Apache-2.0

# Quickstart start: starts the two deployments that setup.sh prepared: the managed Data Plane (which
# also signs operators into the Control Plane's console) and the Control Plane. Run setup.sh once first.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -f ".quickstart-setup-done" ]; then
    echo "❌ The quickstart has not been set up yet. Run ./setup.sh first."
    exit 1
fi

# shellcheck source=quickstart/bootstrap.sh
source "$SCRIPT_DIR/quickstart-bootstrap.sh"

cleaned=false
cleanup() {
    $cleaned && return 0
    cleaned=true
    echo -e "\n🛑 Stopping Control Plane and Data Plane..."
    kill_port "$CP_PORT"
    kill_port "$DP_PORT"
    wait 2>/dev/null || true
    echo "✅ Stopped."
}
trap cleanup INT TERM EXIT

kill_port "$CP_PORT"
kill_port "$DP_PORT"

echo "========================================="
echo "   ThunderID Quickstart"
echo "========================================="
echo ""
echo "⚡ Starting the Data Plane..."
(cd dp && ./start.sh) &

echo "⚡ Starting the Control Plane..."
(cd cp && ./start-cp.sh) &

sleep 2

echo ""
echo "🚀 Quickstart running:"
echo "  📱 Data Plane (managed):"
echo "      🚪 Gate (Login/Register): https://localhost:$DP_PORT/gate"
echo "      🛠️  Admin Console (Users, Agents, Groups, Roles): https://localhost:$DP_PORT/console"
echo "  🛠️  Control Plane Console: https://localhost:$CP_PORT/console"
echo ""
echo "  The Data Plane is already registered as a runtime on the Control Plane. The Control Plane"
echo "  holds the projects and the list of runtimes; its console administers the applications, users,"
echo "  flows and the rest on the Data Plane directly, with the admin account created in setup."
echo ""
echo "Press Ctrl+C to stop both."

wait
