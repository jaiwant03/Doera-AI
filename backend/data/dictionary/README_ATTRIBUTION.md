# DOERA AI File-Based Dictionary & Multilingual Lexical Resources

All lexical data is stored strictly in local project files (never in MongoDB).

## 1. Princeton WordNet 3.1 (`wordnet-db@3.1.14`)
- **Location**: `backend/node_modules/wordnet-db/dict/`
- **Licence**: MIT License (`wordnet-db` package) / Princeton WordNet 3.1 License (permissive open-source redistribution)
- **Access Pattern**: Zero-RAM on-disk binary search (`index.noun`, `index.verb`, `index.adj`, `index.adv`) + byte-offset reads (`data.noun`, `data.verb`, `data.adj`, `data.adv`) + 500-entry LRU cache.

## 2. Curated Multi-Word Idioms & Phrasal Verbs
- **Location**: `backend/data/dictionary/idioms_and_phrasal_verbs.json`
- **Licence**: Project-authored original entries.

## 3. Curated English ↔ Tamil Bilingual Lexicon
- **Location**: `backend/data/dictionary/multilingual_tamil.json`
- **Licence**: Project-authored original entries.
- **Scope**: Supported English ↔ Tamil vocabulary and common everyday phrases; arbitrary full-sentence machine translation is outside deterministic local scope and is reported honestly.
