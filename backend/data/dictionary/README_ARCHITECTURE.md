# DOERA AI — General-Purpose Offline Knowledge Library Architecture

> **Status Notice:** Of the 12 domain directories introduced in this architecture expansion, **`education/` (`10` files, `1,154` records)**, **`career/` (`10` files, `1,082` records)**, **`lifestyle/` (`10` files, `1,035` records)**, **`health/` (`10` files, `1,034` records)**, **`entertainment/` (`10` files, `1,037` records)**, **`society/` (`10` files, `1,038` records)**, **`practical/` (`10` files, `1,048` records)**, **`environment/` (`10` files, `1,029` records)**, **`creative/` (`10` files, `1,007` records)**, and **`reasoning/` (`10` files, `1,004` records)** are now populated (`contentStatus: "populated"`). The remaining **2 domains (`20` files)** remain **empty scaffolds only (`records: []`, `recordCount: 0`)** awaiting separate content prompts.

All datasets are stored strictly as local UTF-8 JSON files under `backend/data/dictionary/` (zero MongoDB dictionary storage, zero external AI APIs, zero downloaded LLM weights).

## 1. Pre-Existing Populated Datasets (Preserved Unchanged — 11 Files, 11,577 Records)

Note that actual filenames on disk differ slightly from abbreviated editor names:

| Dataset ID | Actual Relative Path | Category | Records |
| --- | --- | --- | ---: |
| `acronyms` | `abbreviations/acronyms.json` | `abbreviations` | 1,098 |
| `everyday_vocabulary` | `vocabulary/everyday_and_expressive.json` | `vocabulary` | 1,276 |
| `idioms_and_phrasal_verbs` | `idioms_and_phrasal_verbs.json` *(root)* | `vocabulary` | 1,126 |
| `proper_nouns_entities` | `entities/proper_nouns_and_entities.json` | `entities` | 1,130 |
| `technology_concepts` | `concepts/technology_concepts.json` | `concepts` | 1,115 |
| `ai_data_science_concepts` | `concepts/ai_data_science_concepts.json` | `concepts` | 1,055 |
| `business_professional_concepts` | `concepts/business_professional_concepts.json` | `concepts` | 1,047 |
| `science_and_math_concepts` | `concepts/science_and_math_concepts.json` | `concepts` | 1,065 |
| `english_grammar` | `grammar/english_grammar.json` | `grammar` | 1,288 |
| `six_language_lexicon` | `translation/six_language_lexicon.json` | `translation` | 1,339 |
| `multilingual_tamil` | `multilingual_tamil.json` *(root)* | `translation` | 38 |

Plus external zero-RAM on-disk lexical resource: **Princeton WordNet 3.1** (`wordnet-db@3.1.14`, 147,478 unique lemmas / 155,467 POS index entries). See [README_ATTRIBUTION.md](./README_ATTRIBUTION.md) for license attribution.

## 2. Expanded 12-Domain Directory Architecture (120 Empty Scaffolds)

All new files follow the versioned `schemaVersion: "1.0.0"` container:

```json
{
  "metadata": {
    "datasetId": "<domain>_<subcategory>",
    "domain": "<domain>",
    "category": "<domain>",
    "subcategory": "<subcategory>",
    "title": "<Human Title>",
    "schemaVersion": "1.0.0",
    "datasetVersion": "0.1.0",
    "language": ["en"],
    "recordCount": 0,
    "contentStatus": "scaffold_empty",
    "provenance": "...",
    "license": "...",
    "specializedFieldsNote": "...",
    "recordSchema": { "required": [...], "optional": [...] }
  },
  "records": []
}
```

### Standard Record Fields (Future Population)

- **Required:** `id`, `canonicalName`, `domain`, `definition`, `provenance`, `lastVerifiedDate`
- **Optional common fields:** `aliases`, `category`, `subcategory`, `simpleExplanation`, `detailedExplanation`, `practicalExample`, `relatedConcepts`, `commonQuestions`, `searchKeywords`, `difficulty`, `language`
- **Domain-specialized fields:** Permitted as documented in each file's `metadata.specializedFieldsNote` (e.g. `ingredients` and `steps` for recipes; `scientificName` and `conservationStatus` for species; `teamSize` and `scoringRules` for sports).

### Folder Listing

#### `education/` — Education (priority 26, 10 files — **POPULATED: 1,154 records**)
- `education/school_subjects.json` — School Subjects *(221 records, incl. 85 verified MCQs)*
- `education/college_academics.json` — College Academics *(107 records)*
- `education/examinations.json` — Examinations *(107 records)*
- `education/study_skills.json` — Study Skills *(105 records)*
- `education/academic_writing.json` — Academic Writing *(104 records)*
- `education/competitive_examinations.json` — Competitive Examinations *(102 records, incl. 20 placement interview questions)*
- `education/scholarships_and_admissions.json` — Scholarships and Admissions *(102 records)*
- `education/research_and_thesis.json` — Research and Thesis *(102 records)*
- `education/laboratory_experiments.json` — Laboratory Experiments *(102 records)*
- `education/educational_terminology.json` — Educational Terminology *(102 records)*

#### `career/` — Career and Professional Development (priority 27, 10 files — **POPULATED: 1,082 records**)
- `career/careers_and_professions.json` — Careers and Professions *(148 records)*
- `career/job_interviews.json` — Job Interviews *(105 records, incl. 50 verified Java & 25 verified HR Q&As)*
- `career/resume_and_jobs.json` — Resume and Jobs *(105 records, incl. fresher resume, cover letter & resignation letter templates)*
- `career/workplace_knowledge.json` — Workplace Knowledge *(103 records)*
- `career/professional_skills.json` — Professional Skills *(105 records)*
- `career/internships_and_training.json` — Internships and Training *(102 records)*
- `career/freelancing_and_remote_work.json` — Freelancing and Remote Work *(103 records)*
- `career/leadership_and_management.json` — Leadership and Management *(103 records)*
- `career/office_communication.json` — Office Communication *(103 records)*
- `career/career_planning.json` — Career Planning *(105 records)*

#### `lifestyle/` — Personal Development and Social Life (priority 29, 10 files — **POPULATED: 1,035 records**)
- `lifestyle/personal_development.json` — Personal Development *(105 records)*
- `lifestyle/relationships_and_social_life.json` — Relationships and Social Life *(105 records)*
- `lifestyle/daily_life.json` — Daily Life *(102 records)*
- `lifestyle/home_and_household.json` — Home and Household *(102 records)*
- `lifestyle/fashion_and_personal_care.json` — Fashion and Personal Care *(105 records)*
- `lifestyle/personality_and_behavior.json` — Personality and Behavior *(102 records)*
- `lifestyle/emotions_and_feelings.json` — Emotions and Feelings *(105 records)*
- `lifestyle/communication_and_etiquette.json` — Communication and Etiquette *(102 records)*
- `lifestyle/habits_and_productivity.json` — Habits and Productivity *(105 records)*
- `lifestyle/life_skills.json` — Life Skills *(102 records)*

#### `health/` — Health and Wellness (priority 31, 10 files — **POPULATED: 1,034 records**)
- `health/human_anatomy.json` — Human Anatomy *(103 records)*
- `health/human_physiology.json` — Human Physiology *(103 records)*
- `health/nutrition_and_food.json` — Nutrition and Food *(105 records)*
- `health/fitness_and_exercise.json` — Fitness and Exercise *(105 records)*
- `health/sleep_and_hygiene.json` — Sleep and Hygiene *(102 records)*
- `health/mental_wellness.json` — Mental Wellness *(102 records)*
- `health/first_aid_and_safety.json` — First Aid and Safety *(102 records)*
- `health/medical_terminology.json` — Medical Terminology *(105 records)*
- `health/human_health.json` — Human Health *(105 records)*
- `health/healthcare_systems.json` — Healthcare Systems *(102 records)*

#### `entertainment/` — Entertainment and Games (priority 33, 10 files — **POPULATED: 1,037 records**)
- `entertainment/games_and_gaming.json` — Games and Gaming *(105 records)*
- `entertainment/sports_and_rules.json` — Sports and Rules *(100 records)*
- `entertainment/movies_and_television.json` — Movies and Television *(106 records)*
- `entertainment/music_and_art.json` — Music and Art *(105 records)*
- `entertainment/books_and_literature.json` — Books and Literature *(105 records)*
- `entertainment/anime_and_animation.json` — Anime and Animation *(105 records)*
- `entertainment/esports.json` — Esports *(102 records)*
- `entertainment/puzzles_and_board_games.json` — Puzzles and Board Games *(105 records)*
- `entertainment/celebrities_and_pop_culture.json` — Celebrities and Pop Culture *(102 records)*
- `entertainment/entertainment_terminology.json` — Entertainment Terminology *(102 records)*

#### `society/` — Society, History and Culture (priority 35, 10 files — **POPULATED: 1,038 records**)
- `society/history_and_civilization.json` — History and Civilization *(108 records)*
- `society/culture_and_traditions.json` — Culture and Traditions *(104 records)*
- `society/law_and_citizenship.json` — Law and Citizenship *(108 records)*
- `society/religion_and_philosophy.json` — Religion and Philosophy *(106 records)*
- `society/sociology_and_psychology.json` — Sociology and Psychology *(102 records)*
- `society/politics_and_government.json` — Politics and Government *(102 records)*
- `society/human_rights.json` — Human Rights *(102 records)*
- `society/international_relations.json` — International Relations *(102 records)*
- `society/social_issues.json` — Social Issues *(102 records)*
- `society/ethics_and_morality.json` — Ethics and Morality *(102 records)*

#### `practical/` — Practical Everyday Knowledge (priority 37, 10 files — **POPULATED: 1,048 records**)
- `practical/travel_and_tourism.json` — Travel and Tourism *(105 records)*
- `practical/transportation.json` — Transportation *(102 records)*
- `practical/cooking_and_recipes.json` — Cooking and Recipes *(110 records)*
- `practical/personal_finance.json` — Personal Finance *(105 records)*
- `practical/banking_and_payments.json` — Banking and Payments *(102 records)*
- `practical/everyday_how_to.json` — Everyday How-To *(113 records)*
- `practical/household_management.json` — Household Management *(102 records)*
- `practical/shopping_and_products.json` — Shopping and Products *(102 records)*
- `practical/digital_literacy.json` — Digital Literacy *(105 records)*
- `practical/consumer_awareness.json` — Consumer Awareness *(102 records)*

#### `environment/` — Environment, Geography and Living Things (priority 39, 10 files — **POPULATED: 1,029 records**)
- `environment/animals_and_birds.json` — Animals and Birds *(110 records)*
- `environment/insects_and_wildlife.json` — Insects and Wildlife *(100 records)*
- `environment/marine_life.json` — Marine Life *(102 records)*
- `environment/plants_and_nature.json` — Plants and Nature *(108 records)*
- `environment/ecology_and_environment.json` — Ecology and Environment *(102 records)*
- `environment/biodiversity_and_conservation.json` — Biodiversity and Conservation *(102 records)*
- `environment/geography_and_places.json` — Geography and Places *(105 records)*
- `environment/agriculture.json` — Agriculture *(101 records)*
- `environment/weather_and_climate.json` — Weather and Climate *(99 records)*
- `environment/natural_resources.json` — Natural Resources *(100 records)*

#### `creative/` — Creative Knowledge and Content Creation (priority 41, 10 files — **POPULATED: 1,007 records**)
- `creative/creative_writing.json` — Creative Writing *(102 records)*
- `creative/poetry_and_storytelling.json` — Poetry and Storytelling *(101 records)*
- `creative/communication_and_speeches.json` — Communication and Speeches *(100 records)*
- `creative/design_and_creativity.json` — Design and Creativity *(102 records)*
- `creative/graphic_and_ui_design.json` — Graphic and UI Design *(102 records)*
- `creative/photography_and_video.json` — Photography and Video *(100 records)*
- `creative/art_and_crafts.json` — Art and Crafts *(100 records)*
- `creative/content_creation.json` — Content Creation *(100 records)*
- `creative/marketing_content.json` — Marketing Content *(100 records)*
- `creative/presentation_and_documentation.json` — Presentation and Documentation *(100 records)*

#### `reasoning/` — Reasoning and Problem Solving (priority 43, 10 files — **POPULATED: 1,004 records**)
- `reasoning/logic_and_reasoning.json` — Logic and Reasoning *(104 records)*
- `reasoning/critical_thinking.json` — Critical Thinking *(100 records)*
- `reasoning/analytical_reasoning.json` — Analytical Reasoning *(100 records)*
- `reasoning/problem_solving.json` — Problem Solving *(100 records)*
- `reasoning/decision_making.json` — Decision Making *(100 records)*
- `reasoning/scenario_analysis.json` — Scenario Analysis *(100 records)*
- `reasoning/puzzles_and_riddles.json` — Puzzles and Riddles *(100 records)*
- `reasoning/patterns_and_sequences.json` — Patterns and Sequences *(100 records)*
- `reasoning/everyday_calculations.json` — Everyday Calculations *(100 records)*
- `reasoning/estimation_and_measurement.json` — Estimation and Measurement *(100 records)*

#### `general/` — Additional Human Knowledge (priority 43, 10 files — **POPULATED: 1,018 records**)
- `general/inventions_and_discoveries.json` — Inventions and Discoveries *(108 records)*
- `general/famous_personalities.json` — Famous Personalities *(102 records, deduplicated against proper_nouns_and_entities.json)*
- `general/organizations_and_institutions.json` — Organizations and Institutions *(104 records, deduplicated against proper_nouns_and_entities.json)*
- `general/festivals_and_celebrations.json` — Festivals and Celebrations *(100 records)*
- `general/transportation_and_vehicles.json` — Transportation and Vehicles *(101 records)*
- `general/materials_and_substances.json` — Materials and Substances *(100 records)*
- `general/products_and_brands.json` — Products and Brands *(103 records, deduplicated against proper_nouns_and_entities.json)*
- `general/occupations_and_trades.json` — Occupations and Trades *(100 records)*
- `general/architecture_and_buildings.json` — Architecture and Buildings *(100 records)*
- `general/general_knowledge.json` — General Knowledge *(100 records)*

#### `languages/` — Language and Communication Expansion (priority 45, 10 files — **POPULATED: 1,003 records**)
- `languages/world_languages.json` — World Languages *(102 records, native scripts preserved)*
- `languages/pronunciation_and_phonetics.json` — Pronunciation and Phonetics *(100 records, IPA & common tricky words)*
- `languages/linguistics.json` — Linguistics *(101 records)*
- `languages/sentence_patterns.json` — Sentence Patterns *(100 records)*
- `languages/conversational_english.json` — Conversational English *(100 records)*
- `languages/business_english.json` — Business English *(100 records)*
- `languages/writing_and_composition.json` — Writing and Composition *(100 records)*
- `languages/translation_examples.json` — Translation Examples *(100 records, 6-language phrasebook, complementary to `translation/six_language_lexicon.json`)*
- `languages/common_language_errors.json` — Common Language Errors *(100 records, complementary to `grammar/english_grammar.json`)*
- `languages/vocabulary_relationships.json` — Vocabulary Relationships *(100 records, complementary to WordNet)*

## 3. Zero-Duplication Ownership Policy

To prevent conflicting or duplicated entries when populating future domain datasets:

- **Named entities (people, places, organizations):** `entities/proper_nouns_and_entities.json` remains authoritative; `general/famous_personalities.json` and `general/organizations_and_institutions.json` should store only supplementary profiles not already covered (cross-reference with `entityRef`).
- **Grammar rules & irregular verbs:** `grammar/english_grammar.json` remains authoritative; `languages/common_language_errors.json` adds complementary usage traps (`grammarRef`).
- **Six-language lexical translations:** `translation/six_language_lexicon.json` remains authoritative; `languages/translation_examples.json` adds contextual sentence examples (`lexiconRef`).
- **Core STEM, AI/ML, CS, and Business concepts:** `concepts/*.json` remain authoritative; new domains should cross-reference existing concept IDs via `relatedConcepts`.
- **Word definitions:** Princeton WordNet 3.1 + `vocabulary/everyday_and_expressive.json` + `idioms_and_phrasal_verbs.json` remain authoritative.

## 4. Runtime Loading, Caching & Safety

- **Manifest discovery:** All 131 local JSON files (11 populated + 120 scaffolds) are registered in `metadata/manifest.json` with exact `recordCount`, exact `byteSize`, `countSpec`, `validationStatus`, `contentStatus`, `provenance`, and `searchPriority` (`10–32` populated, `50` WordNet, `60–71` domain scaffolds).
- **Lazy loading:** `backend/src/services/conversational/conceptKnowledgeLoader.js` reads files only when requested by registered manifest ID. `listDatasetsByDomain()` performs zero disk reads. `findDomainRecords()` skips datasets with `recordCount === 0` so empty scaffolds incur zero disk I/O and zero RAM overhead.
- **Bounded LRU cache:** `datasetCache` enforces a bounded cache limit (default `32` datasets) with LRU eviction that avoids thrashing core dictionary datasets when non-pinned datasets are scanned.
- **Path safety & fallback:** Manifest paths undergo strict root-containment, traversal, null-byte, URL-scheme, and symlink checks. Missing or malformed datasets return safe structured errors instead of throwing.
