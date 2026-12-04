# @zcode/zcode-cua

API-compatible placeholder for the upstream Computer Use Helper. The legacy
Helper surfaces (Computer Use runtime, broker RPC, Helper
install/launch/verify, PiP session client, native addon loader) reports
**unavailable** and fails closed, predicates about official CUA frames are
`false`, and permission ports keep their privacy fail-closed semantics.

The generic Windows x64 desktop edition selects its open-source Cua Driver backend
through the [trusted node_repl host](../../docs/fork/08-windows-computer-use.md).

License: Apache-2.0.
