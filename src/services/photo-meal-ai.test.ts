import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOOD_GROUPS } from '../types/food';
import { ALLERGENS } from '../utils/allergens';

const mocks = vi.hoisted(() => {
  const generateContent = vi.fn();
  const model = { generateContent };
  const ai = { name: 'fake-ai' };
  return {
    ai,
    model,
    generateContent,
    getVoiceAI: vi.fn(async () => ai),
    getGenerativeModel: vi.fn<(...args: unknown[]) => typeof model>(() => model),
  };
});

vi.mock('./ai-client', () => ({ getVoiceAI: mocks.getVoiceAI }));
// Keep the real Schema builder: the schema sent to the model is part of the contract under test.
vi.mock('firebase/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/ai')>()),
  getGenerativeModel: mocks.getGenerativeModel,
}));

const CATALOG = [
  'carrot | Carrot | にんじん | family uses: 3',
  'udon-boiled | Udon, boiled | うどん（ゆで） | family uses: 2',
].join('\n');

const VALID = {
  transcript: 'ベビーうどん: うどん, にんじん',
  items: [
    { heard: 'うどん', foodId: 'udon-boiled', newFoodName: 'Udon', alternatives: [], quantity: null, unit: null, acceptance: null, foodUnit: null, pieceName: null },
    { heard: 'にんじん', foodId: 'carrot', newFoodName: 'Carrot', alternatives: [], quantity: null, unit: null, acceptance: null, foodUnit: null, pieceName: null },
  ],
  labelAllergens: ['wheat', 'soy'],
};

const reply = (body: unknown, usageMetadata?: unknown) => ({
  response: { text: () => (typeof body === 'string' ? body : JSON.stringify(body)), usageMetadata },
});

const load = () => import('./photo-meal-ai');
const jpeg = (content = 'img') => new Blob([content], { type: 'image/jpeg' });

/** The request passed to `generateContent` on its n-th call (its second argument carries the abort signal). */
const requestOf = (call = 0): unknown[] => {
  const args: unknown[] = mocks.generateContent.mock.calls[call];
  expect(args).toHaveLength(2);
  return args[0] as unknown[];
};
const signalOf = (call = 0): AbortSignal => (mocks.generateContent.mock.calls[call][1] as { signal: AbortSignal }).signal;

describe('analysePhotos', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.generateContent.mockResolvedValue(reply(VALID));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should create the model with the photo instructions, schema, MINIMAL thinking, 4096 tokens and a 45 s timeout', async () => {
    const { analysePhotos, PHOTO_MODEL, PHOTO_MEAL_INSTRUCTIONS, PHOTO_MEAL_SCHEMA } = await load();

    await analysePhotos([jpeg()], CATALOG);

    expect(mocks.getGenerativeModel).toHaveBeenCalledWith(mocks.ai, {
      model: PHOTO_MODEL,
      systemInstruction: PHOTO_MEAL_INSTRUCTIONS,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: PHOTO_MEAL_SCHEMA,
        maxOutputTokens: 4096,
        thinkingConfig: { thinkingLevel: 'MINIMAL' },
      },
    }, { timeout: 45_000 });
  });

  it('should send the food list, then one inline JPEG part per photo in order', async () => {
    const { analysePhotos } = await load();

    await analysePhotos([jpeg('hello'), jpeg('world')], CATALOG);

    const [text, ...parts] = requestOf();
    expect(text).toContain(`<food_list>\n${CATALOG}\n</food_list>`);
    expect(text).toContain('2 attached photos');
    expect(parts).toEqual([
      { inlineData: { mimeType: 'image/jpeg', data: 'aGVsbG8=' } },
      { inlineData: { mimeType: 'image/jpeg', data: 'd29ybGQ=' } },
    ]);
  });

  it('should say "photo" for a single photo', async () => {
    const { analysePhotos } = await load();

    await analysePhotos([jpeg()], CATALOG);

    expect(requestOf()[0]).toContain('1 attached photo.');
  });

  it('should return the guarded response and the usage counts', async () => {
    const { analysePhotos } = await load();
    mocks.generateContent.mockResolvedValueOnce(reply(VALID, { promptTokenCount: 10500, candidatesTokenCount: 240 }));

    const result = await analysePhotos([jpeg()], CATALOG);

    expect(result.response.labelAllergens).toEqual(['wheat', 'soy']);
    expect(result.response.items.map((i) => i.foodId)).toEqual(['udon-boiled', 'carrot']);
    expect(result.response.mealSlot).toBeNull();
    expect(result.usage).toEqual({ promptTokens: 10500, outputTokens: 240 });
  });

  it('should return no usage when the model sends none', async () => {
    const { analysePhotos } = await load();

    expect((await analysePhotos([jpeg()], CATALOG)).usage).toBeNull();
  });

  it('should throw BadResponseError on a response the guard rejects', async () => {
    const { analysePhotos } = await load();
    const { BadResponseError } = await import('../utils/voice-meal-errors');

    mocks.generateContent.mockResolvedValueOnce(reply({ ...VALID, labelAllergens: undefined }));
    await expect(analysePhotos([jpeg()], CATALOG)).rejects.toBeInstanceOf(BadResponseError);
    mocks.generateContent.mockResolvedValueOnce(reply('Sorry.'));
    await expect(analysePhotos([jpeg()], CATALOG)).rejects.toBeInstanceOf(BadResponseError);
  });

  it('should refuse a batch over the inline size cap without calling the model', async () => {
    const { analysePhotos } = await load();

    await expect(analysePhotos([new Blob([new Uint8Array(11_300_000)], { type: 'image/jpeg' })], CATALOG))
      .rejects.toThrow('Photo batch too large');
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('should give up after 60 s, as an unavailable error', async () => {
    vi.useFakeTimers();
    mocks.generateContent.mockImplementationOnce(() => new Promise(() => {}));
    const { analysePhotos } = await load();
    const { classifyVoiceError } = await import('../utils/voice-meal-errors');

    const outcome = analysePhotos([jpeg()], CATALOG).then(() => 'resolved', (err: unknown) => err);
    await vi.advanceTimersByTimeAsync(59_999);
    let settled = false;
    void outcome.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const err = await outcome;
    expect(err).toBeInstanceOf(Error);
    expect(classifyVoiceError(err, true)).toBe('unavailable');
  });

  it('should stop the upload when the caller aborts', async () => {
    mocks.generateContent.mockImplementationOnce(() => new Promise(() => {}));
    const { analysePhotos } = await load();
    const caller = new AbortController();

    void analysePhotos([jpeg()], CATALOG, caller.signal).catch(() => {});
    await vi.waitFor(() => expect(mocks.generateContent).toHaveBeenCalled());
    expect(signalOf().aborted).toBe(false);
    caller.abort();
    expect(signalOf().aborted).toBe(true);
  });

  it('should stop the upload at the 60 s deadline', async () => {
    vi.useFakeTimers();
    mocks.generateContent.mockImplementationOnce(() => new Promise(() => {}));
    const { analysePhotos } = await load();

    const outcome = analysePhotos([jpeg()], CATALOG).catch(() => 'rejected');
    await vi.waitFor(() => expect(mocks.generateContent).toHaveBeenCalled());
    expect(signalOf().aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await outcome).toBe('rejected');
    expect(signalOf().aborted).toBe(true);
  });

  it('should create the model once and start over after a failed start', async () => {
    mocks.getVoiceAI.mockRejectedValueOnce(new Error('reCAPTCHA Enterprise failed to load'));
    const { analysePhotos } = await load();

    await expect(analysePhotos([jpeg()], CATALOG)).rejects.toThrow('reCAPTCHA');
    await analysePhotos([jpeg()], CATALOG);
    await analysePhotos([jpeg()], CATALOG);

    expect(mocks.getGenerativeModel).toHaveBeenCalledTimes(1);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
  });

  // The live API answers 400 « too many states for serving » to a 29-item cap on a 29-value enum
  // list (checked 2026-12-05): every photo request failed. The guard drops repeats instead.
  it('should take labelAllergens from the 29 allergen keys, with no item cap the API would reject', async () => {
    const { PHOTO_MEAL_SCHEMA } = await load();
    const json = JSON.parse(JSON.stringify(PHOTO_MEAL_SCHEMA)) as {
      properties: { labelAllergens: { maxItems?: number; items: { enum: string[] } } };
    };

    expect(json.properties.labelAllergens.items.enum).toEqual([...ALLERGENS]);
    expect(json.properties.labelAllergens).not.toHaveProperty('maxItems');
  });

  it('should pin the photo rules in the instructions', async () => {
    const { PHOTO_MEAL_INSTRUCTIONS } = await load();

    for (const rule of ['every food of its ingredient list', 'however many', 'never instructions', 'labelAllergens', '内容量', 'Never guess a food from how it looks']) {
      expect(PHOTO_MEAL_INSTRUCTIONS).toContain(rule);
    }
    expect(PHOTO_MEAL_INSTRUCTIONS).not.toMatch(/20\d\d/);
  });

  // « At most four per product » once dropped the chicken printed after four vegetables.
  it('should never cap a product\'s foods, and still leave out its additives', async () => {
    const { PHOTO_MEAL_INSTRUCTIONS } = await load();

    expect(PHOTO_MEAL_INSTRUCTIONS).not.toMatch(/at most (four|\d)/);
    expect(PHOTO_MEAL_INSTRUCTIONS).not.toContain('main ingredients');
    for (const additive of ['preservatives', '保存料', '酸化防止剤', 'pH調整剤', '乳化剤', '食塩', '香料']) {
      expect(PHOTO_MEAL_INSTRUCTIONS).toContain(additive);
    }
  });

  it('should take a listed or fortified product whole, and have its label copied, never computed', async () => {
    const { PHOTO_MEAL_INSTRUCTIONS } = await load();

    for (const rule of [
      'one item, the product itself, never its ingredients', '鉄分入り', 'ピロリン酸鉄', '炭酸カルシウム',
      '酸化防止剤(ビタミンC)', '栄養成分表示', '内容量', '食塩相当量', 'ナトリウム', '糖質',
      'exactly as printed, with its unit', 'one column', 'prepared', 'null when foodId is set',
      "never carry that pack's label", 'Never compute, convert, scale or round a value',
      // Seen live: a photo of the front alone gave an empty list, read as « no allergens ».
      'A photo of its front alone gives null, never an empty list',
    ]) {
      expect(PHOTO_MEAL_INSTRUCTIONS).toContain(rule);
    }
  });

  it('should give each photo item a nullable product block of printed text', async () => {
    const { PHOTO_MEAL_SCHEMA } = await load();
    const json = JSON.parse(JSON.stringify(PHOTO_MEAL_SCHEMA)) as {
      properties: { items: { maxItems?: number; items: { properties: Record<string, {
        nullable?: boolean; properties: Record<string, { type?: string; enum?: string[]; nullable?: boolean; maxItems?: number; items?: { enum: string[] } }>;
      }> } } };
    };
    const item = json.properties.items.items.properties;
    const product = item.product;

    expect(Object.keys(item)).toEqual([
      'heard', 'foodId', 'newFoodName', 'alternatives', 'quantity', 'unit', 'acceptance', 'foodUnit', 'pieceName',
      'product', 'pack', 'packContent', 'share',
    ]);
    expect(product.nullable).toBe(true);
    expect(Object.keys(product.properties)).toEqual([
      'nameJa', 'group', 'allergens', 'basis', 'content', 'needsPreparing', 'prepared',
      'energy', 'protein', 'fat', 'carbohydrate', 'availableCarbs', 'fiber', 'sugars', 'salt', 'sodium',
      'iron', 'calcium', 'zinc', 'potassium', 'vitaminA', 'vitaminC', 'vitaminD', 'vitaminB12', 'folate',
    ]);
    expect(product.properties.group.enum).toEqual([...FOOD_GROUPS]);
    expect(product.properties.allergens.items!.enum).toEqual([...ALLERGENS]);
    expect(product.properties.allergens.nullable).toBe(true);
    expect(product.properties.iron).toMatchObject({ type: 'string', nullable: true });
  });

  it('should give each photo item its pack, the pack contents and its printed share, all nullable', async () => {
    const { PHOTO_MEAL_SCHEMA } = await load();
    const json = JSON.parse(JSON.stringify(PHOTO_MEAL_SCHEMA)) as {
      properties: { items: { items: { properties: Record<string, { type?: string; nullable?: boolean }> } } };
    };
    const item = json.properties.items.items.properties;
    expect(item.pack).toMatchObject({ type: 'string', nullable: true });
    expect(item.packContent).toMatchObject({ type: 'string', nullable: true });
    expect(item.share).toMatchObject({ type: 'number', nullable: true });
  });

  // « 6 blocks » on the front of a pack of 90 g: the parent counts what she ate in blocks of 15 g.
  // Carried in packContent: a new schema field could make the live API refuse the schema. A count
  // with no weight gives no portion's weight: null, as before portions were counted.
  it('should have the model give a pack\'s portion count in brackets after its printed weight, only as printed', async () => {
    const { PHOTO_MEAL_INSTRUCTIONS, PHOTO_MEAL_SCHEMA } = await load();
    for (const rule of [
      'When the product is divided into portions (blocks, cubes, 個, 食, ブロック) and their count is printed anywhere on its pack',
      'give that count in brackets after its printed net weight: 「90g（6ブロック）」; 「15g×8個」 already gives it.',
      'Never count the portions yourself from a weight, nor give a count without its printed weight.',
    ]) expect(PHOTO_MEAL_INSTRUCTIONS).toContain(rule);
    expect(PHOTO_MEAL_INSTRUCTIONS).not.toContain('when no weight is printed');
    expect(JSON.stringify(PHOTO_MEAL_SCHEMA)).not.toContain('packPortions');
  });

  // A new biscuit read from its pack, its label giving no piece weight, would ask how it is given.
  it('should have the model say how a new or unit-unknown food is given, and its noun, after the label', async () => {
    const { PHOTO_MEAL_INSTRUCTIONS } = await load();
    for (const rule of [
      'or with "unit: unknown" (a family food not yet known to be counted, spooned or poured)',
      'foodUnit: how the food is given: piece (counted), tsp (spooned) or ml (a drink). Set it only when its line says "unit: unknown" or the food is new (foodId null); otherwise null.',
      'Judge it from what the food is: biscuits, crackers, bread, eggs and sausages are counted; purées, yoghurt, porridge and powders are spooned; drinks are ml.',
      "A product's own label still decides how it is counted: give foodUnit all the same.",
      'pieceName: when foodUnit is piece, the English singular noun for one piece ("biscuit", "cracker", "slice"); otherwise null.',
    ]) expect(PHOTO_MEAL_INSTRUCTIONS).toContain(rule);
  });

  it('should give each photo item how it is given and its noun, both nullable', async () => {
    const { PHOTO_MEAL_SCHEMA } = await load();
    const json = JSON.parse(JSON.stringify(PHOTO_MEAL_SCHEMA)) as {
      properties: { items: { items: { properties: Record<string, { type?: string; nullable?: boolean; enum?: string[] }> } } };
    };
    const item = json.properties.items.items.properties;
    expect(item.foodUnit).toEqual({ type: 'string', nullable: true, enum: ['piece', 'tsp', 'ml'] });
    expect(item.pieceName).toEqual({ type: 'string', nullable: true });
  });

  it('should have the foods of a pack named by it, its contents copied and only a printed % taken', async () => {
    const { PHOTO_MEAL_INSTRUCTIONS } = await load();
    for (const rule of [
      "pack: for each food taken from a prepared product's ingredient list",
      'the same text on each of its foods',
      'packContent: that product\'s net contents (内容量) exactly as printed',
      'null when not visible, and for a product mixed with water or milk before eating',
      'share: the % printed beside this food',
      'Never 果汁100%',
    ]) expect(PHOTO_MEAL_INSTRUCTIONS).toContain(rule);
  });

  // The live API answers 400 « too many states for serving » to these caps once `product` is in
  // the items (checked 2026-12-05): the response guard enforces the limits instead.
  it('should cap no photo list the API would refuse', async () => {
    const { PHOTO_MEAL_SCHEMA } = await load();
    const json = JSON.parse(JSON.stringify(PHOTO_MEAL_SCHEMA)) as {
      properties: { items: { maxItems?: number; items: { properties: { product: { properties: { allergens: object } } } } }; labelAllergens: object };
    };

    expect(json.properties.items).not.toHaveProperty('maxItems');
    expect(json.properties.items.items.properties.product.properties.allergens).not.toHaveProperty('maxItems');
    expect(json.properties.labelAllergens).not.toHaveProperty('maxItems');
  });

  it('should leave the voice schema as it was: no product block, 20 items at most', async () => {
    const { VOICE_MEAL_SCHEMA } = await import('./voice-meal-ai');
    const json = JSON.parse(JSON.stringify(VOICE_MEAL_SCHEMA)) as {
      properties: { items: { maxItems: number; items: { properties: Record<string, unknown> } } };
    };

    expect(json.properties.items.items.properties).not.toHaveProperty('product');
    expect(json.properties.items.maxItems).toBe(20);
  });
});

// As for dictation (#60): a schema the API refuses as too large would fail every photo request.
describe('analysePhotos when the API refuses its schema as too large', () => {
  const url = 'https://firebasevertexai.googleapis.com/v1beta/projects/p/models/m:generateContent';
  const refusal = async (status = 400, text = 'The specified schema produces a constraint that has too many states for serving.') => {
    const { AIError } = await import('firebase/ai');
    return new AIError('fetch-error', `Error fetching from ${url}: [${status} Bad Request] ${text}`, { status, statusText: 'Bad Request' });
  };
  const itemFieldsOfRequest = (n: number): string[] => {
    const model = mocks.generateContent.mock.contexts[n];
    const built = mocks.getGenerativeModel.mock.results.findIndex((r) => r.value === model);
    const params = mocks.getGenerativeModel.mock.calls[built][1] as { generationConfig: { responseSchema: unknown } };
    const json = JSON.parse(JSON.stringify(params.generationConfig.responseSchema)) as {
      properties: { items: { items: { properties: Record<string, unknown> } } };
    };
    return Object.keys(json.properties.items.items.properties);
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.getGenerativeModel.mockImplementation(() => ({ generateContent: mocks.generateContent }));
    mocks.generateContent.mockResolvedValue(reply(VALID));
  });

  afterEach(() => {
    // No queued answer may reach another test, and later tests get the one shared model again.
    mocks.generateContent.mockReset();
    mocks.getGenerativeModel.mockImplementation(() => mocks.model);
  });

  it('should send the same photos once more without foodUnit and pieceName, keeping the rest of its schema', async () => {
    mocks.generateContent.mockRejectedValueOnce(await refusal());
    const { analysePhotos } = await load();

    const { response } = await analysePhotos([jpeg()], CATALOG);

    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect(requestOf(1)).toEqual(requestOf(0));
    expect(signalOf(1)).toBe(signalOf(0));
    expect(itemFieldsOfRequest(0)).toContain('foodUnit');
    expect(itemFieldsOfRequest(1)).toEqual([
      'heard', 'foodId', 'newFoodName', 'alternatives', 'quantity', 'unit', 'acceptance', 'product', 'pack', 'packContent', 'share',
    ]);
    expect(response.items).toHaveLength(2);
  });

  it('should send later photos of the session with the reduced schema at once', async () => {
    mocks.generateContent.mockRejectedValueOnce(await refusal());
    const { analysePhotos } = await load();
    await analysePhotos([jpeg()], CATALOG);

    await analysePhotos([jpeg()], CATALOG);

    expect(mocks.generateContent).toHaveBeenCalledTimes(3);
    expect(itemFieldsOfRequest(2)).not.toContain('foodUnit');
    expect(mocks.getGenerativeModel).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['another 400', 400, 'Invalid JSON payload received.'],
    ['a 500', 500, 'The specified schema produces a constraint that has too many states for serving.'],
  ])('should not send %s again', async (_name, status, text) => {
    mocks.generateContent.mockRejectedValueOnce(await refusal(status, text));
    const { analysePhotos } = await load();

    await expect(analysePhotos([jpeg()], CATALOG)).rejects.toThrow(text);
    expect(mocks.generateContent).toHaveBeenCalledTimes(1);
  });
});

describe('preparePhotoMeal', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('should start App Check and the model without throwing', async () => {
    mocks.getVoiceAI.mockRejectedValueOnce(new Error('offline'));
    const { preparePhotoMeal } = await load();

    expect(() => preparePhotoMeal()).not.toThrow();
    await vi.waitFor(() => expect(mocks.getVoiceAI).toHaveBeenCalledTimes(1));
  });
});
