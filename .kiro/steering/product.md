# Product

## What Lantern Kit is

Lantern Kit is an open-source starter template for offline-first web apps that must keep working when the internet goes down: disaster shelters, field surveys, remote areas. Data is saved on the device first and synced later without losing anyone's edits.

It is built for the Kiroween hackathon (Skeleton Crew category) and proven with two demo apps: Shelter Check-in and Field Survey.

## Target users

- Responders and volunteers in disaster shelters who check people in on flaky or absent connectivity.
- Field surveyors collecting data in remote areas with no signal.
- Developers who need to ship a mission-critical offline-first app quickly, starting from Lantern Kit rather than from zero.

## Problem

Offline is the normal case in the field, not the exception. Most web apps treat connectivity loss as an error state, block the user, or silently drop edits made while offline. Lantern Kit inverts that: the app is fully usable offline, and sync is a background process that never loses an edit.

## Positioning

A MIT-licensed starter template, not a SaaS. Developers clone it, get the offline data layer, sync, and accessible UI primitives in place, and build their domain app on top.

## Product rules

- **Offline is the normal case.** Design every flow to complete fully offline. Never block the user on network state, a sync round-trip, or a server response.
- **Never silently lose an edit.** Every user action is persisted locally before anything else happens. Sync conflicts are resolved without discarding anyone's edits; when in doubt, keep both and surface it.
- **Big, simple, accessible UI.** Large touch targets, plain language, keyboard and screen-reader support. Field conditions (gloves, stress, glare) are the design baseline, not an edge case.
- **Halloween lantern theme, always readable.** The theme is decorative; contrast, legibility, and accessible color use always win over atmosphere.
- **Demo data must be fictional.** No real names, no real locations, no real identifiers in seeds, fixtures, or screenshots.
- **Honest sync status.** The sync indicator shown to users must always tell the truth and use only these states: synced, pending (with a count of unsynced changes), syncing, offline, error. Never show "synced" while local changes are unsynced.
- **In-app airplane mode toggle.** Every app ships a visible toggle that fully stops all network calls, for demos and testing. When on, no request leaves the device; the app must keep working exactly as it would with no signal.

## Success criteria (hackathon)

- Shelter Check-in works end to end: check in a person while offline, reconnect, and see the record synced with no lost edits.
- Field Survey works end to end: fill forms offline, sync later, edits from two devices merge without data loss.
- A developer can clone the repo and run both apps with a documented, minimal setup.
