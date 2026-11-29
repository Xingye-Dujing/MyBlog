# -*- coding: utf-8 -*-
"""Test-only HTTP helper for loopback servers.

Windows closes a just-served loopback connection immediately; the client can
observe that as WinError 10053/10054 while reading an otherwise complete
response. Retry only those transport errors so real HTTP/server failures keep
failing the test.
"""
from __future__ import annotations

import time
import urllib.request

TRANSIENT = (ConnectionAbortedError, ConnectionResetError)


def open_with_retry(request, timeout=10, attempts=3):
    for attempt in range(attempts):
        try:
            return urllib.request.urlopen(request, timeout=timeout)
        except TRANSIENT:
            if attempt == attempts - 1:
                raise
            time.sleep(0.05)
