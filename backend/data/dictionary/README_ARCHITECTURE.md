# DOERA AI — General-Purpose Offline Knowledge Library Architecture

> **Status Notice:** Of the 12 domain directories introduced in this architecture expansion, **`education/` (`10` files, `1,154` verified records)** and **`career/` (`10` files, `1,082` verified records)** are now populated (`contentStatus: "populated"`). The remaining **10 domains (`100` files)** remain **empty scaffolds only (`records: []`, `recordCount: 0`)** awaiting separate content prompts.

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

#### `lifestyle/` — Personal Development and Social Life (priority 62, 10 files)
- `lifestyle/personal_development.json` — Personal Development *(0 records, scaffold)*
- `lifestyle/relationships_and_social_life.json` — Relationships and Social Life *(0 records, scaffold)*
- `lifestyle/daily_life.json` — Daily Life *(0 records, scaffold)*
- `lifestyle/home_and_household.json` — Home and Household *(0 records, scaffold)*
- `lifestyle/fashion_and_personal_care.json` — Fashion and Personal Care *(0 records, scaffold)*
- `lifestyle/personality_and_behavior.json` — Personality and Behavior *(0 records, scaffold)*
- `lifestyle/emotions_and_feelings.json` — Emotions and Feelings *(0 records, scaffold)*
- `lifestyle/communication_and_etiquette.json` — Communication and Etiquette *(0 records, scaffold)*
- `lifestyle/habits_and_productivity.json` — Habits and Productivity *(0 records, scaffold)*
- `lifestyle/life_skills.json` — Life Skills *(0 records, scaffold)*

#### `health/` — Health and Wellness (priority 63, 10 files)
- `health/human_health.json` — Human Health *(0 records, scaffold)*
- `health/nutrition_and_food.json` — Nutrition and Food *(0 records, scaffold)*
- `health/fitness_and_exercise.json` — Fitness and Exercise *(0 records, scaffold)*
- `health/mental_wellness.json` — Mental Wellness *(0 records, scaffold)*
- `health/medical_terminology.json` — Medical Terminology *(0 records, scaffold)*
- `health/human_anatomy.json` — Human Anatomy *(0 records, scaffold)*
- `health/human_physiology.json` — Human Physiology *(0 records, scaffold)*
- `health/first_aid_and_safety.json` — First Aid and Safety *(0 records, scaffold)*
- `health/sleep_and_hygiene.json` — Sleep and Hygiene *(0 records, scaffold)*
- `health/healthcare_systems.json` — Healthcare Systems *(0 records, scaffold)*

#### `entertainment/` — Entertainment and Games (priority 64, 10 files)
- `entertainment/games_and_gaming.json` — Games and Gaming *(0 records, scaffold)*
- `entertainment/sports_and_rules.json` — Sports and Rules *(0 records, scaffold)*
- `entertainment/movies_and_television.json` — Movies and Television *(0 records, scaffold)*
- `entertainment/music_and_art.json` — Music and Art *(0 records, scaffold)*
- `entertainment/books_and_literature.json` — Books and Literature *(0 records, scaffold)*
- `entertainment/anime_and_animation.json` — Anime and Animation *(0 records, scaffold)*
- `entertainment/esports.json` — Esports *(0 records, scaffold)*
- `entertainment/puzzles_and_board_games.json` — Puzzles and Board Games *(0 records, scaffold)*
- `entertainment/celebrities_and_pop_culture.json` — Celebrities and Pop Culture *(0 records, scaffold)*
- `entertainment/entertainment_terminology.json` — Entertainment Terminology *(0 records, scaffold)*

#### `society/` — Society, History and Culture (priority 65, 10 files)
- `society/history_and_civilization.json` — History and Civilization *(0 records, scaffold)*
- `society/culture_and_traditions.json` — Culture and Traditions *(0 records, scaffold)*
- `society/law_and_citizenship.json` — Law and Citizenship *(0 records, scaffold)*
- `society/religion_and_philosophy.json` — Religion and Philosophy *(0 records, scaffold)*
- `society/sociology_and_psychology.json` — Sociology and Psychology *(0 records, scaffold)*
- `society/politics_and_government.json` — Politics and Government *(0 records, scaffold)*
- `society/human_rights.json` — Human Rights *(0 records, scaffold)*
- `society/international_relations.json` — International Relations *(0 records, scaffold)*
- `society/social_issues.json` — Social Issues *(0 records, scaffold)*
- `society/ethics_and_morality.json` — Ethics and Morality *(0 records, scaffold)*

#### `practical/` — Practical Everyday Knowledge (priority 66, 10 files)
- `practical/travel_and_tourism.json` — Travel and Tourism *(0 records, scaffold)*
- `practical/cooking_and_recipes.json` — Cooking and Recipes *(0 records, scaffold)*
- `practical/personal_finance.json` — Personal Finance *(0 records, scaffold)*
- `practical/everyday_how_to.json` — Everyday How-To *(0 records, scaffold)*
- `practical/digital_literacy.json` — Digital Literacy *(0 records, scaffold)*
- `practical/shopping_and_products.json` — Shopping and Products *(0 records, scaffold)*
- `practical/transportation.json` — Transportation *(0 records, scaffold)*
- `practical/household_management.json` — Household Management *(0 records, scaffold)*
- `practical/banking_and_payments.json` — Banking and Payments *(0 records, scaffold)*
- `practical/consumer_awareness.json` — Consumer Awareness *(0 records, scaffold)*

#### `environment/` — Environment, Geography and Living Things (priority 67, 10 files)
- `environment/animals_and_birds.json` — Animals and Birds *(0 records, scaffold)*
- `environment/plants_and_nature.json` — Plants and Nature *(0 records, scaffold)*
- `environment/ecology_and_environment.json` — Ecology and Environment *(0 records, scaffold)*
- `environment/agriculture.json` — Agriculture *(0 records, scaffold)*
- `environment/geography_and_places.json` — Geography and Places *(0 records, scaffold)*
- `environment/marine_life.json` — Marine Life *(0 records, scaffold)*
- `environment/insects_and_wildlife.json` — Insects and Wildlife *(0 records, scaffold)*
- `environment/biodiversity_and_conservation.json` — Biodiversity and Conservation *(0 records, scaffold)*
- `environment/weather_and_climate.json` — Weather and Climate *(0 records, scaffold)*
- `environment/natural_resources.json` — Natural Resources *(0 records, scaffold)*

#### `creative/` — Creative Knowledge and Content Creation (priority 68, 10 files)
- `creative/creative_writing.json` — Creative Writing *(0 records, scaffold)*
- `creative/communication_and_speeches.json` — Communication and Speeches *(0 records, scaffold)*
- `creative/design_and_creativity.json` — Design and Creativity *(0 records, scaffold)*
- `creative/content_creation.json` — Content Creation *(0 records, scaffold)*
- `creative/photography_and_video.json` — Photography and Video *(0 records, scaffold)*
- `creative/graphic_and_ui_design.json` — Graphic and UI Design *(0 records, scaffold)*
- `creative/poetry_and_storytelling.json` — Poetry and Storytelling *(0 records, scaffold)*
- `creative/marketing_content.json` — Marketing Content *(0 records, scaffold)*
- `creative/art_and_crafts.json` — Art and Crafts *(0 records, scaffold)*
- `creative/presentation_and_documentation.json` — Presentation and Documentation *(0 records, scaffold)*

#### `reasoning/` — Reasoning and Problem Solving (priority 69, 10 files)
- `reasoning/logic_and_reasoning.json` — Logic and Reasoning *(0 records, scaffold)*
- `reasoning/puzzles_and_riddles.json` — Puzzles and Riddles *(0 records, scaffold)*
- `reasoning/decision_making.json` — Decision Making *(0 records, scaffold)*
- `reasoning/everyday_calculations.json` — Everyday Calculations *(0 records, scaffold)*
- `reasoning/critical_thinking.json` — Critical Thinking *(0 records, scaffold)*
- `reasoning/analytical_reasoning.json` — Analytical Reasoning *(0 records, scaffold)*
- `reasoning/problem_solving.json` — Problem Solving *(0 records, scaffold)*
- `reasoning/estimation_and_measurement.json` — Estimation and Measurement *(0 records, scaffold)*
- `reasoning/patterns_and_sequences.json` — Patterns and Sequences *(0 records, scaffold)*
- `reasoning/scenario_analysis.json` — Scenario Analysis *(0 records, scaffold)*

#### `general/` — Additional Human Knowledge (priority 70, 10 files)
- `general/inventions_and_discoveries.json` — Inventions and Discoveries *(0 records, scaffold)*
- `general/famous_personalities.json` — Famous Personalities *(0 records, scaffold)*
- `general/organizations_and_institutions.json` — Organizations and Institutions *(0 records, scaffold)*
- `general/festivals_and_celebrations.json` — Festivals and Celebrations *(0 records, scaffold)*
- `general/transportation_and_vehicles.json` — Transportation and Vehicles *(0 records, scaffold)*
- `general/materials_and_substances.json` — Materials and Substances *(0 records, scaffold)*
- `general/products_and_brands.json` — Products and Brands *(0 records, scaffold)*
- `general/occupations_and_trades.json` — Occupations and Trades *(0 records, scaffold)*
- `general/architecture_and_buildings.json` — Architecture and Buildings *(0 records, scaffold)*
- `general/general_knowledge.json` — General Knowledge *(0 records, scaffold)*

#### `languages/` — Language and Communication Expansion (priority 71, 10 files)
- `languages/world_languages.json` — World Languages *(0 records, scaffold)*
- `languages/pronunciation_and_phonetics.json` — Pronunciation and Phonetics *(0 records, scaffold)*
- `languages/linguistics.json` — Linguistics *(0 records, scaffold)*
- `languages/sentence_patterns.json` — Sentence Patterns *(0 records, scaffold)*
- `languages/conversational_english.json` — Conversational English *(0 records, scaffold)*
- `languages/business_english.json` — Business English *(0 records, scaffold)*
- `languages/writing_and_composition.json` — Writing and Composition *(0 records, scaffold)*
- `languages/translation_examples.json` — Translation Examples *(0 records, scaffold)*
- `languages/common_language_errors.json` — Common Language Errors *(0 records, scaffold)*
- `languages/vocabulary_relationships.json` — Vocabulary Relationships *(0 records, scaffold)*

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
