/**
 * DOERA AI — Universal Parent–Child Subconcept & Answer-Scope Engine
 *
 * Prevents broad parent concept records (e.g., "React Hooks") from overriding
 * exact child subconcept queries (e.g., "What is useContext() in React Hooks?"),
 * and selects ONLY the field(s) requested by the user's scope:
 *   SPECIFIC_DEFINITION | PURPOSE | WORKING | EXAMPLE | ADVANTAGES | COMPARISON
 *
 * Zero external APIs, zero MongoDB storage, zero modification to protected features.
 */

const SUBCONCEPTS = {
  react_usecontext: {
    id: 'react_usecontext',
    parentId: 'react_hooks',
    domain: 'Technology',
    subdomain: 'React Hooks',
    canonicalName: 'useContext() in React',
    aliases: ['usecontext', 'usecontext()', 'usecontext hook', 'usecontext function', 'react usecontext', 'reacts usecontext'],
    definition: '`useContext()` is a React Hook that allows a functional component to read and subscribe to a context value created using React\'s Context API.',
    simpleExplanation: 'It allows components to access shared data—such as a theme, language, or logged-in user—without passing props manually through every intermediate component (avoiding prop drilling).',
    purpose: 'We use `useContext()` to share global or tree-wide values (theme, authentication state, locale, settings) directly with deeply nested components so you do not have to pass props down level by level.',
    working: 'Call `useContext(MyContext)` at the top level of your component. React walks up the component tree to find the nearest matching `<MyContext.Provider value={...}>`. Whenever that Provider\'s `value` changes, every component reading it via `useContext(MyContext)` automatically re-renders with the updated value.',
    syntax: 'const value = useContext(MyContext);',
    example: `\`\`\`jsx\nimport { createContext, useContext } from "react";\n\nconst ThemeContext = createContext("light");\n\nfunction MyComponent() {\n  const theme = useContext(ThemeContext);\n\n  return <p>Current theme: {theme}</p>;\n}\n\`\`\``,
    exampleExplanation: '1. `createContext("light")` defines a context with default value `"light"`.\n2. `useContext(ThemeContext)` inside `MyComponent` reads the nearest Provider\'s value (or falls back to `"light"` when no Provider wraps it).\n3. React automatically re-renders `MyComponent` whenever the Provider value updates.',
    important: '`useContext()` must be called at the top level of a function component or custom Hook. It reads the nearest matching context Provider value above it.',
    advantages: [
      'Eliminates repetitive **prop drilling** through middle components that do not need the data.',
      'Keeps deeply nested consumer components concise and readable.',
      'Automatically re-renders subscribers whenever the nearest Provider value changes.',
    ],
  },
  react_usestate: {
    id: 'react_usestate',
    parentId: 'react_hooks',
    domain: 'Technology',
    subdomain: 'React Hooks',
    canonicalName: 'useState() in React',
    aliases: ['usestate', 'usestate()', 'usestate hook', 'react usestate'],
    definition: '`useState()` is a React Hook that lets a functional component store and update local state that persists across re-renders.',
    simpleExplanation: 'It gives a component its own memory box: calling the setter function updates the value and tells React to re-render the UI.',
    purpose: 'We use `useState()` whenever a component needs to track changing UI data such as counters, form inputs, toggles, or modal visibility.',
    working: 'Calling `useState(initialValue)` returns a `[value, setValue]` pair. When you call `setValue(newValue)`, React schedules a re-render with the new value (always replace objects/arrays immutably rather than mutating them directly).',
    syntax: 'const [state, setState] = useState(initialState);',
    example: `\`\`\`jsx\nimport { useState } from "react";\n\nfunction Counter() {\n  const [count, setCount] = useState(0);\n  return <button onClick={() => setCount(c => c + 1)}>Count: {count}</button>;\n}\n\`\`\``,
    exampleExplanation: 'Clicking the button calls `setCount(c => c + 1)`, which increments `count` safely using the previous state value and triggers React to re-render the button label.',
    important: 'Never mutate state directly (e.g., `state.x = 1`); always call the setter function (`setState`).',
    advantages: [
      'Simple, built-in local state management inside functional components.',
      'Supports functional updates (`c => c + 1`) to avoid stale state bugs.',
    ],
  },
  react_useeffect: {
    id: 'react_useeffect',
    parentId: 'react_hooks',
    domain: 'Technology',
    subdomain: 'React Hooks',
    canonicalName: 'useEffect() in React',
    aliases: ['useeffect', 'useeffect()', 'useeffect hook', 'react useeffect'],
    definition: '`useEffect()` is a React Hook that synchronizes a functional component with external systems—such as APIs, timers, subscriptions, or the browser DOM—after render.',
    simpleExplanation: 'It runs extra side-effect code after React updates the screen, and lets you clean up timers or listeners when the component unmounts.',
    purpose: 'We use `useEffect()` for tasks outside pure UI rendering, such as fetching data, subscribing to events, updating `document.title`, or setting intervals.',
    working: 'React runs the effect function after painting the DOM. The optional dependency array `[deps]` controls when it re-runs (`[]` = once on mount; `[id]` = whenever `id` changes). Returning a cleanup function cancels pending subscriptions or timers.',
    syntax: 'useEffect(() => {\n  // side effect\n  return () => { /* cleanup */ };\n}, [dependencies]);',
    example: `\`\`\`jsx\nimport { useEffect } from "react";\n\nfunction PageTitle({ title }) {\n  useEffect(() => {\n    document.title = title;\n  }, [title]);\n  return <h1>{title}</h1>;\n}\n\`\`\``,
    exampleExplanation: 'Whenever the `title` prop changes, the effect runs after render and synchronizes the browser tab title with `document.title`.',
    important: 'Always include reactive values read inside the effect in its dependency array and clean up timers/listeners.',
    advantages: [
      'Keeps side effects cleanly separated from pure JSX rendering logic.',
      'Built-in cleanup prevents memory leaks and duplicate subscriptions.',
    ],
  },
  react_useref: {
    id: 'react_useref',
    parentId: 'react_hooks',
    domain: 'Technology',
    subdomain: 'React Hooks',
    canonicalName: 'useRef() in React',
    aliases: ['useref', 'useref()', 'useref hook', 'react useref'],
    definition: '`useRef()` is a React Hook that returns a mutable `{ current }` object persisting across renders **without triggering a re-render** when modified.',
    simpleExplanation: 'It acts like a sticky note attached to a component—great for storing DOM element references or timer IDs silently.',
    purpose: 'We use `useRef()` to access DOM nodes directly (e.g., focusing an input) or keep mutable values like interval IDs without causing unnecessary UI re-renders.',
    working: 'On first render, `useRef(initialValue)` creates `{ current: initialValue }`. React returns the exact same object reference on every subsequent render.',
    syntax: 'const ref = useRef(initialValue);',
    example: `\`\`\`jsx\nimport { useRef } from "react";\n\nfunction FocusInput() {\n  const inputRef = useRef(null);\n  return (\n    <>\n      <input ref={inputRef} />\n      <button onClick={() => inputRef.current?.focus()}>Focus</button>\n    </>\n  );\n}\n\`\`\``,
    exampleExplanation: 'React attaches the `<input>` DOM node to `inputRef.current`; clicking the button calls `.focus()` directly without any re-render.',
    important: 'Mutating `ref.current` does not re-render the component—use `useState` for values that must update the UI.',
    advantages: [
      'Direct, safe DOM access inside functional components.',
      'Persists mutable values without extra render cycles.',
    ],
  },
  react_usememo: {
    id: 'react_usememo',
    parentId: 'react_hooks',
    domain: 'Technology',
    subdomain: 'React Hooks',
    canonicalName: 'useMemo() in React',
    aliases: ['usememo', 'usememo()', 'usememo hook', 'react usememo'],
    definition: '`useMemo()` is a React Hook that caches (memoizes) the **result of an expensive calculation** between re-renders until its dependencies change.',
    simpleExplanation: 'It remembers a computed answer so React does not redo heavy sorting or filtering on every unrelated render.',
    purpose: 'We use `useMemo()` to skip costly recalculations or preserve referential equality for derived objects/arrays passed to memoized children.',
    working: 'React runs the factory function on initial render and stores the returned value. On later renders, it recomputes only when a dependency in `[deps]` changes.',
    syntax: 'const cachedValue = useMemo(() => compute(a, b), [a, b]);',
    example: `\`\`\`jsx\nconst visibleItems = useMemo(\n  () => items.filter(i => i.active),\n  [items]\n);\n\`\`\``,
    exampleExplanation: '`items.filter(...)` runs again only when `items` changes, reusing the cached array during unrelated parent renders.',
    important: 'Do not wrap trivial calculations in `useMemo()`—memoization itself carries slight memory/comparison overhead.',
    advantages: [
      'Avoids redundant expensive computations across renders.',
      'Stabilizes derived object/array references for downstream hooks or `React.memo`.',
    ],
  },
  js_closure: {
    id: 'js_closure',
    parentId: 'javascript',
    domain: 'Technology',
    subdomain: 'JavaScript',
    canonicalName: 'Closure in JavaScript',
    aliases: ['closure', 'closures', 'js closure', 'javascript closure', 'closure in javascript', 'closures in javascript'],
    definition: 'A **closure** in JavaScript is the combination of a function bundled together with references to its **surrounding lexical environment** (the variables in scope where it was created).',
    simpleExplanation: 'A closure lets an inner function "remember" and keep using variables from its outer function even after the outer function has finished running.',
    purpose: 'Closures enable private state/encapsulation, function factories, event handlers, and memoization in JavaScript.',
    working: 'When an inner function is created inside an outer function and returned (or passed elsewhere), JavaScript retains a live reference to the outer function\'s variable scope instead of garbage-collecting it.',
    syntax: 'function outer() {\n  let x = 0;\n  return () => ++x;\n}',
    example: `\`\`\`js\nfunction makeCounter() {\n  let count = 0;\n  return () => ++count;\n}\nconst next = makeCounter();\nconsole.log(next()); // 1\nconsole.log(next()); // 2\n\`\`\``,
    exampleExplanation: 'Even though `makeCounter()` has already returned, the inner arrow function keeps a live closure over `count`, incrementing it from `1` to `2`.',
    important: 'Closures capture **live variable bindings**, not frozen snapshot values.',
    advantages: [
      'Enables true data privacy without exposing internal variables globally.',
      'Powers clean functional patterns like callbacks, currying, and partial application.',
    ],
  },
  js_promise: {
    id: 'js_promise',
    parentId: 'javascript',
    domain: 'Technology',
    subdomain: 'JavaScript',
    canonicalName: 'Promise in JavaScript',
    aliases: ['promise', 'promises', 'js promise', 'javascript promise', 'promise in javascript', 'promises in javascript'],
    definition: 'A **Promise** in JavaScript is an object representing the eventual completion or failure of an asynchronous operation, existing in one of three states: **pending**, **fulfilled**, or **rejected**.',
    simpleExplanation: 'It is a placeholder receipt for a future result—like fetching API data—so your code stays non-blocking while waiting.',
    purpose: 'Promises replace deeply nested "callback hell" with clean, chainable `.then()` / `.catch()` / `async/await` error handling.',
    working: 'An executor receives `(resolve, reject)`. Calling `resolve(value)` transitions the Promise to fulfilled; calling `reject(err)` transitions it to rejected. Once settled, a Promise never changes state again.',
    syntax: 'const p = new Promise((resolve, reject) => { /* async work */ });',
    example: `\`\`\`js\nfetch('/api/data')\n  .then(res => res.json())\n  .then(data => console.log(data))\n  .catch(err => console.error(err));\n\`\`\``,
    exampleExplanation: '`fetch` immediately returns a pending Promise; `.then()` runs when it fulfills and `.catch()` handles any rejection cleanly.',
    important: 'Unhandled Promise rejections can crash Node.js processes—always attach `.catch()` or `try/catch` with `await`.',
    advantages: [
      'Flattens asynchronous chains and centralizes error handling.',
      'Supports parallel coordination via `Promise.all()` and `Promise.allSettled()`.',
    ],
  },
};

const ALIAS_MAP = new Map();
for (const rec of Object.values(SUBCONCEPTS)) {
  for (const a of rec.aliases) {
    ALIAS_MAP.set(a.toLowerCase(), rec);
  }
}

function normalizeToken(s = '') {
  return String(s || '')
    .toLowerCase()
    .replace(/\(\s*\)/g, '')
    .replace(/['’]s\b/g, '')
    .replace(/[?!.,;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyAnswerScope(rawText = '') {
  const lower = String(rawText || '').toLowerCase();
  if (/\b(?:compare|difference\s+between|differences?\s+between|\bvs\b|versus)\b/i.test(lower)) return 'COMPARISON';
  if (/\b(?:explain\s+(?:the|that|this)\s+example)\b/i.test(lower)) return 'EXAMPLE_EXPLANATION';
  if (/\b(?:give\s+(?:me\s+)?(?:an?\s+)?example|with\s+(?:an?\s+)?example|example\s+of)\b/i.test(lower)) return 'EXAMPLE';
  if (/\b(?:why\s+(?:do\s+we\s+use|is\s+.+\s+used)|purpose\s+of|what\s+is\s+the\s+purpose)\b/i.test(lower)) return 'PURPOSE';
  if (/\b(?:how\s+does\s+.+\s+work)\b/i.test(lower)) return 'WORKING';
  if (/\b(?:advantages?|benefits?|pros)\b/i.test(lower)) return 'ADVANTAGES';
  if (/\b(?:describe|description)\b/i.test(lower)) return 'DESCRIPTION';
  return 'SPECIFIC_DEFINITION';
}

function formatSubconceptByScope(rec, scope) {
  if (scope === 'PURPOSE') {
    return `**Purpose of ${rec.canonicalName}**\n\n${rec.purpose}\n\n**In simple English:** ${rec.simpleExplanation}`;
  }
  if (scope === 'WORKING') {
    return `**How ${rec.canonicalName} Works**\n\n${rec.working}\n\n**Syntax:**\n\n\`\`\`jsx\n${rec.syntax}\n\`\`\``;
  }
  if (scope === 'EXAMPLE') {
    return `**Example of ${rec.canonicalName}**\n\n${rec.example}`;
  }
  if (scope === 'EXAMPLE_EXPLANATION') {
    return `**Explanation of the ${rec.canonicalName} Example**\n\n${rec.exampleExplanation}`;
  }
  if (scope === 'ADVANTAGES') {
    return `**Key Advantages of ${rec.canonicalName}**\n\n${rec.advantages.map((a) => `- ${a}`).join('\n')}`;
  }
  // SPECIFIC_DEFINITION / DESCRIPTION — focused ONLY on the requested child concept (NO sibling hooks!)
  const parts = [
    `**${rec.canonicalName}**`,
    `**Definition:** ${rec.definition}`,
    `**In simple English:** ${rec.simpleExplanation}`,
  ];
  if (rec.syntax) parts.push(`**Syntax:**\n\n\`\`\`${rec.domain === 'Technology' && /react/i.test(rec.canonicalName) ? 'jsx' : 'js'}\n${rec.syntax}\n\`\`\``);
  if (rec.example) parts.push(`**Example:**\n\n${rec.example}`);
  if (rec.important) parts.push(`**Important:** ${rec.important}`);
  return parts.join('\n\n');
}

function compareTwoSubconcepts(a, b) {
  return [
    `### ${a.canonicalName} vs ${b.canonicalName}`,
    `| Aspect | ${a.canonicalName} | ${b.canonicalName} |\n| --- | --- | --- |\n| **Purpose** | ${a.purpose} | ${b.purpose} |\n| **Syntax** | \`${a.syntax.split('\n')[0]}\` | \`${b.syntax.split('\n')[0]}\` |\n| **Key Note** | ${a.important} | ${b.important} |`,
  ].join('\n\n');
}

/**
 * Matches exact child subconcepts BEFORE parent concepts (e.g., "What is useContext() in React Hooks?" -> react_usecontext, NOT react_hooks).
 * Also handles comparisons of two subconcepts ("Compare useState and useContext") and contextual follow-ups.
 */
export function resolveSubconceptQuery(rawText = '', convState = {}) {
  const raw = String(rawText || '').trim();
  if (!raw) return null;
  const norm = normalizeToken(raw);
  const scope = classifyAnswerScope(raw);

  // 1. Comparison between two known subconcepts (e.g., "Compare useState and useContext")
  if (scope === 'COMPARISON') {
    const matched = [];
    for (const rec of Object.values(SUBCONCEPTS)) {
      const hit = rec.aliases.some((a) => new RegExp(`\\b${a.replace(/[()]/g, '')}\\b`, 'i').test(norm));
      if (hit && !matched.find((m) => m.id === rec.id)) matched.push(rec);
    }
    if (matched.length >= 2) {
      return {
        handled: true,
        conversationalIntent: 'COMPARISON',
        topicId: `sub:${matched[0].id}_vs_${matched[1].id}`,
        topicTitle: `${matched[0].canonicalName} vs ${matched[1].canonicalName}`,
        response: compareTwoSubconcepts(matched[0], matched[1]),
        listedItems: [],
      };
    }
  }

  // 2. Follow-up on active subconcept (e.g., "Give me an example." / "Explain the example." after useContext)
  if (convState?.lastTopicId?.startsWith('sub:') && !convState.lastTopicId.includes('_vs_')) {
    const subId = convState.lastTopicId.replace(/^sub:/, '');
    const active = SUBCONCEPTS[subId];
    if (active && ['EXAMPLE', 'EXAMPLE_EXPLANATION', 'PURPOSE', 'WORKING', 'ADVANTAGES'].includes(scope)) {
      // Make sure user didn't name a different subconcept
      const mentionsOther = Object.values(SUBCONCEPTS).some((r) => r.id !== active.id && r.aliases.some((a) => new RegExp(`\\b${a.replace(/[()]/g, '')}\\b`, 'i').test(norm)));
      if (!mentionsOther && /\b(?:example|why|purpose|how\s+does\s+it|advantages?|benefits?)\b/i.test(raw)) {
        return {
          handled: true,
          conversationalIntent: 'CONCEPT_EXPLANATION',
          topicId: `sub:${active.id}`,
          topicTitle: active.canonicalName,
          response: formatSubconceptByScope(active, scope),
          listedItems: [],
        };
      }
    }
  }

  // 3. Direct exact subconcept detection (even when parent like "in React Hooks" is mentioned!)
  // Guard: common English words like "closure" or "promise" require technical context (or exact bare JS ask).
  const hasTechContext = /\b(?:react|javascript|js|hook|hooks|code|programming|function|async|frontend)\b/i.test(raw);
  for (const [alias, rec] of ALIAS_MAP.entries()) {
    const cleanAlias = alias.replace(/[()]/g, '');
    if (cleanAlias.length < 4) continue;
    const isAmbiguousEnglish = cleanAlias === 'closure' || cleanAlias === 'closures' || cleanAlias === 'promise' || cleanAlias === 'promises';
    if (isAmbiguousEnglish && !hasTechContext) continue;
    if (new RegExp(`\\b${cleanAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(norm)) {
      return {
        handled: true,
        conversationalIntent: 'CONCEPT_EXPLANATION',
        topicId: `sub:${rec.id}`,
        topicTitle: rec.canonicalName,
        response: formatSubconceptByScope(rec, scope),
        listedItems: [],
      };
    }
  }

  return null;
}

export function getSubconceptParentId(subId = '') {
  const clean = String(subId || '').replace(/^sub:/, '');
  return SUBCONCEPTS[clean]?.parentId || null;
}
