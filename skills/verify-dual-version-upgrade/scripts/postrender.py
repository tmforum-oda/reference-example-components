#!/usr/bin/env python3
"""Helm post-renderer for images built locally and never pushed.

The charts set `imagePullPolicy: Always`, so a pod with a `-local` image would fail to
pull. This changes every pull policy to IfNotPresent:

    helm upgrade r1 charts/<C> -n components --values local-values.yaml \
         --post-renderer python --post-renderer-args <skill>/scripts/postrender.py

Use it for the install of the previous chart too: otherwise the upgrade changes the
pull policy of the init Jobs, and Kubernetes refuses to change a Job's pod template.
"""
import re
import sys


def render(text):
    return re.sub(r"(imagePullPolicy:\s*)[\"']?Always[\"']?", r"\1IfNotPresent", text)


if __name__ == "__main__":
    sys.stdout.write(render(sys.stdin.read()))
