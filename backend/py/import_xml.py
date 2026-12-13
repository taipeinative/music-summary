'''
Import an Apple Music Library XML export as an ITUNES source (dry run by default).

Each track becomes an entry, matched against canonical songs through music_db.matching.
Unmatched tracks are grouped; each group joins a matching pending entry group, or is
proposed for the song of a matching confirmed group, before any new group is created.
Without --apply nothing is written: the connection is read-only.
'''

from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime
from getpass import getpass
import json
import os
from pathlib import Path
import sys

from match import _format_summary_lines, _write_summary_log
from music_db.matching import DEFAULT_FUZZY_LIMIT, DEFAULT_MIN_FUZZY_CONFIDENCE
from music_db.source import XMLSource
import psycopg

BACKEND_DIR = Path(__file__).resolve().parents[1]
DEFAULT_LOG_PATH = BACKEND_DIR / 'log' / 'import_xml.log'

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding = 'utf-8')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding = 'utf-8')


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description = __doc__, formatter_class = argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--xml', required = True, type = Path, help = 'The Library XML export to import.')
    parser.add_argument('--playlist', action = 'append', default = [], help = 'Also include tracks of this playlist (repeatable).')
    parser.add_argument('--all-tracks', action = 'store_true', help = 'Also include "Playlist Only" tracks that are not in the Library.')
    parser.add_argument('--host', default = os.environ.get('PGHOST', 'localhost'))
    parser.add_argument('--port', type = int, default = os.environ.get('PGPORT', '5432'))
    parser.add_argument('--dbname', default = os.environ.get('PGDATABASE', 'music'))
    parser.add_argument('--user', default = os.environ.get('PGUSER', 'auto_script'))
    parser.add_argument('--password', default = os.environ.get('PGPASSWORD'), help = 'Defaults to PGPASSWORD or a hidden prompt.')
    parser.add_argument('--apply', action = 'store_true', help = 'Write the source, entries, mappings, issues, and groups.')
    parser.add_argument('--no-existing-groups', action = 'store_true', help = 'Do not categorize new groups against existing entry groups.')
    parser.add_argument('--no-fuzzy', action = 'store_true', help = 'Skip fuzzy candidate generation.')
    parser.add_argument('--fuzzy-limit', type = int, default = DEFAULT_FUZZY_LIMIT, help = 'Maximum fuzzy candidates per entry.')
    parser.add_argument('--min-fuzzy-confidence', type = float, default = DEFAULT_MIN_FUZZY_CONFIDENCE, help = 'Minimum fuzzy confidence score.')
    parser.add_argument('--json', action = 'store_true', help = 'Print the summary as JSON.')
    parser.add_argument('--details', action = 'store_true', help = 'Include planned mappings, issues, and groups in the output.')
    parser.add_argument('--no-log', action = 'store_true', help = 'Do not write backend/log/import_xml.log.')
    parser.add_argument('--log-path', default = str(DEFAULT_LOG_PATH), help = 'Path to the import log file.')
    args = parser.parse_args(argv)
    started_at = datetime.now().astimezone()

    try:
        xml_source = XMLSource.validate(args.xml, include_playlists = args.playlist, all_tracks = args.all_tracks)
        password = args.password if args.password is not None else getpass('Database password: ')
        options = '' if args.apply else '-c default_transaction_read_only=on'
        with psycopg.connect(
            host = args.host, port = args.port, dbname = args.dbname,
            user = args.user, password = password, connect_timeout = 10, options = options,
        ) as connection:
            if not args.apply:
                connection.read_only = True
            summary = XMLSource.load(
                connection,
                xml_source,
                dry_run = not args.apply,
                include_fuzzy = not args.no_fuzzy,
                fuzzy_limit = args.fuzzy_limit,
                min_fuzzy_confidence = args.min_fuzzy_confidence,
                use_existing_groups = not args.no_existing_groups,
            )
        finished_at = datetime.now().astimezone()

        result = summary.to_dict(include_details = args.details)
        header = _format_header(xml_source)
        if not args.no_log:
            _write_summary_log(summary.to_dict(include_details = True), started_at, finished_at, Path(args.log_path))
        if args.json:
            print(json.dumps({'xml': header, **result}, ensure_ascii = False, indent = 2))
        else:
            print(f'> XML {header["source_file"]} exported {header["export_time"]}')
            print(f'>   Tracks: {header["tracks"]}; skipped: {header["skipped"]} {header["skip_reasons"]}')
            for line in _format_summary_lines(result):
                print(line)
    except Exception as ex:
        parser.error(str(ex))
        return 2
    return 0


def _format_header(xml_source: dict) -> dict:
    return {
        'source_file': xml_source['source_file'],
        'export_time': xml_source['time'].isoformat(),
        'tracks': len(xml_source['tracks']),
        'skipped': len(xml_source['skipped']),
        'skip_reasons': dict(Counter(item['reason'] for item in xml_source['skipped'])),
    }


if __name__ == '__main__':
    sys.exit(main())
