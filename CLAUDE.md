# CLAUDE.md

This file provides guidance to Claude/AI assistants when working with this repository.

## Project Overview

**Granola to Apple Notes Sync** is a Node.js script that syncs meeting notes from Granola AI to Apple Notes on macOS.

- **Type**: Node.js CLI / Script
- **Target**: macOS Apple Notes (via AppleScript)
- **Language**: JavaScript (Node.js)
- **Entry Point**: `index.js`

## Architecture

### `index.js`
The single file contains the `GranolaAppleNotesSync` class which handles:
1.  **Auth**: Reads Granola auth token from `~/Library/Application Support/Granola/supabase.json`.
2.  **Fetching**: Fetches documents using native `fetch`.
3.  **Conversion**: Converts ProseMirror JSON structure from Granola to HTML (compatible with Apple Notes).
4.  **Syncing**: Uses `osascript` (AppleScript) to create/update notes in Apple Notes.

### AppleScript Integration
The script uses `exec` to run `osascript` commands.
- **Find Note**: specific `whose body contains` query to find notes by Granola ID (which is embedded as a hidden HTML div).
- **Create/Update**: Sets `name` (title) and `body` (HTML content).

## key Commands

- `npm start`: Runs the sync process.

## Configuration
Settings are defined in the `SETTINGS` constant at the top of `index.js`.
