#!/usr/bin/env python3
"""Retired local transcription entrypoint.

AssemblyAI is the mandatory production transcription engine. Keeping this filename as a
fail-closed tombstone prevents older handoffs or copied commands from silently reviving the
former faster-whisper fallback. A future user-approved local route requires a new gate change,
explicit user re-approval, provenance contract, and regression coverage.
"""
import sys

sys.stderr.write(
    "REFUSED: transcribe_fast.py is retired. AssemblyAI is mandatory. "
    "On an AssemblyAI key/quota failure, stop and report it to the user; "
    "there is no local production fallback.\n"
)
sys.exit(2)
