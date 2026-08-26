import "jsr:@supabase/functions-js/edge-runtime.d.ts";

/* ======================================================
   CORS
====================================================== */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":
    "GET, POST, OPTIONS",
};

/* ======================================================
   TYPES
====================================================== */

type Festival = {
  id: string;
  name: string;
  date: string;
  startDate: string;
  endDate: string;
  theme: string;
  animation: string;
};

type FestivalConfig = {
  theme: string;
  animation: string;
  beforeDays: number;
  afterDays: number;
  aliases: string[];
};

/* ======================================================
   FESTIVAL CONFIGURATION
====================================================== */

const FESTIVAL_THEMES: Record<string, FestivalConfig> = {
  onam: {
    theme: "onam",
    animation: "flowers",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "thiruvonam",
      "thiru onam",
      "thiruvonam day",
    ],
  },

  vishu: {
    theme: "vishu",
    animation: "flowers",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "vishu",
      "vishu kani",
    ],
  },

  diwali: {
    theme: "diwali",
    animation: "lights",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "diwali",
      "deepavali",
      "deepawali",
    ],
  },

  christmas: {
    theme: "christmas",
    animation: "snow",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "christmas",
      "christmas day",
    ],
  },

  "new-year": {
    theme: "new-year",
    animation: "confetti",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "new year",
      "new year's day",
      "new year day",
    ],
  },

  "independence-day": {
    theme: "independence-day",
    animation: "tricolor",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "independence day",
    ],
  },

  "republic-day": {
    theme: "republic-day",
    animation: "tricolor",
    beforeDays: 5,
    afterDays: 5,
    aliases: [
      "republic day",
    ],
  },
};

/* ======================================================
   DATE HELPERS
====================================================== */

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function addDays(
  dateString: string,
  days: number,
): string {
  const date = new Date(
    `${dateString}T00:00:00Z`,
  );

  date.setUTCDate(
    date.getUTCDate() + days,
  );

  return date
    .toISOString()
    .slice(0, 10);
}

function todayIndia(): string {
  return new Intl.DateTimeFormat(
    "en-CA",
    {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    },
  ).format(new Date());
}

function isValidDate(
  value: string,
): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(
    `${value}T00:00:00Z`,
  );

  if (Number.isNaN(date.getTime())) {
    return false;
  }

  const normalized =
    date.toISOString().slice(0, 10);

  return normalized === value;
}

/* ======================================================
   GENERAL INDIAN FESTIVAL API
====================================================== */

async function getIndianFestivals(): Promise<unknown> {
  const response = await fetch(
    "https://indian-festival-api.vercel.app/api/festivals",
    {
      headers: {
        Accept: "application/json",
      },
    },
  );

  if (!response.ok) {
    throw new Error(
      `Indian festival API failed: ${response.status}`,
    );
  }

  return await response.json();
}

function extractFestivals(
  response: unknown,
): any[] {
  if (Array.isArray(response)) {
    return response;
  }

  if (
    response &&
    typeof response === "object" &&
    Array.isArray(
      (response as any).data,
    )
  ) {
    return (response as any).data;
  }

  if (
    response &&
    typeof response === "object" &&
    Array.isArray(
      (response as any).festivals,
    )
  ) {
    return (response as any).festivals;
  }

  return [];
}

/* ======================================================
   GENERIC FESTIVAL DATE
====================================================== */

function parseDate(
  value: unknown,
): string | null {
  if (
    value === undefined ||
    value === null
  ) {
    return null;
  }

  const text = String(value).trim();

  if (!text) {
    return null;
  }

  const match = text.match(
    /^\d{4}-\d{2}-\d{2}/,
  );

  if (match) {
    return match[0];
  }

  const parsed = new Date(text);

  if (
    Number.isNaN(parsed.getTime())
  ) {
    return null;
  }

  return parsed
    .toISOString()
    .slice(0, 10);
}

function getGenericFestivalDate(
  item: any,
  year: number,
): string | null {
  if (
    !item ||
    typeof item !== "object"
  ) {
    return null;
  }

  const keys = [
    `date_${year}`,
    `date${year}`,
    "date",
    "start_date",
    "startDate",
    "festival_date",
    "festivalDate",
  ];

  for (const key of keys) {
    if (
      item[key] !== undefined &&
      item[key] !== null
    ) {
      const date = parseDate(
        item[key],
      );

      if (date) {
        return date;
      }
    }
  }

  return null;
}

/* ======================================================
   FESTIVAL NAME
====================================================== */

function getFestivalName(
  item: any,
): string {
  return String(
    item?.name ??
      item?.festival ??
      item?.title ??
      item?.festival_name ??
      item?.festivalName ??
      "",
  ).trim();
}

/* ======================================================
   CONFIG MATCHING
====================================================== */

function getConfig(
  name: string,
): FestivalConfig | null {
  const normalized =
    normalizeName(name);

  if (!normalized) {
    return null;
  }

  for (const config of Object.values(
    FESTIVAL_THEMES,
  )) {
    for (const alias of config.aliases) {
      const normalizedAlias =
        normalizeName(alias);

      if (
        normalized === normalizedAlias ||
        normalized.includes(
          normalizedAlias,
        ) ||
        normalizedAlias.includes(
          normalized,
        )
      ) {
        return config;
      }
    }
  }

  return null;
}

/* ======================================================
   ONAM / THIRUVONAM
====================================================== */

/*
 * Onam is handled separately because the generic
 * festival API previously returned an incorrect
 * Kerala Onam date.
 *
 * We use Thiruvonam as the center date.
 */

async function getThiruvonamDate(
  year: number,
): Promise<string | null> {
  const url =
    `https://www.prokerala.com/general/calendar/en-calendar.php?month=8&year=${year}`;

  try {
    const response = await fetch(
      url,
      {
        headers: {
          Accept: "text/html",
          "User-Agent":
            "Mozilla/5.0",
        },
      },
    );

    if (!response.ok) {
      console.error(
        `Kerala calendar failed: ${response.status}`,
      );

      return null;
    }

    const html =
      await response.text();

    /*
     * Convert HTML into readable text.
     */
    const text = html
      .replace(
        /<script[\s\S]*?<\/script>/gi,
        " ",
      )
      .replace(
        /<style[\s\S]*?<\/style>/gi,
        " ",
      )
      .replace(
        /<[^>]+>/g,
        " ",
      )
      .replace(
        /&nbsp;/gi,
        " ",
      )
      .replace(
        /&amp;/gi,
        "&",
      )
      .replace(
        /\s+/g,
        " ",
      )
      .trim();

    /*
     * Try several possible formats.
     */
    const patterns = [
      /(?:^|\s)(\d{1,2})\s+\w{3}\s+\w+\s+Thiruvonam\b/i,

      /(?:^|\s)(\d{1,2})\s+\w{3}\s+Thiruvonam\b/i,

      /(?:^|\s)(\d{1,2})\s+Thiruvonam\b/i,

      /(?:^|\s)(\d{1,2})[^.]{0,100}\bThiruvonam\b/i,
    ];

    for (const pattern of patterns) {
      const match =
        text.match(pattern);

      if (!match) {
        continue;
      }

      const day =
        Number(match[1]);

      if (
        day >= 1 &&
        day <= 31
      ) {
        const result =
          `${year}-08-${String(day).padStart(2, "0")}`;

        console.log(
          "Thiruvonam detected:",
          result,
        );

        return result;
      }
    }

    /*
     * Fallback.
     */
    const lowerText =
      text.toLowerCase();

    const index =
      lowerText.indexOf(
        "thiruvonam",
      );

    if (index >= 0) {
      const surrounding =
        text.slice(
          Math.max(
            0,
            index - 150,
          ),
          Math.min(
            text.length,
            index + 100,
          ),
        );

      const dayMatches =
        surrounding.match(
          /\b([1-9]|[12]\d|3[01])\b/g,
        );

      if (
        dayMatches &&
        dayMatches.length > 0
      ) {
        const day =
          Number(
            dayMatches[
              dayMatches.length - 1
            ],
          );

        if (
          day >= 1 &&
          day <= 31
        ) {
          const result =
            `${year}-08-${String(day).padStart(2, "0")}`;

          console.log(
            "Thiruvonam detected by fallback:",
            result,
          );

          return result;
        }
      }
    }

    console.error(
      "Thiruvonam was not found in Kerala calendar.",
    );

    return null;
  } catch (error) {
    console.error(
      "Unable to fetch Thiruvonam calendar:",
      error,
    );

    return null;
  }
}

/* ======================================================
   BUILD FESTIVAL
====================================================== */

function buildFestival(
  id: string,
  name: string,
  date: string,
  config: FestivalConfig,
): Festival {
  return {
    id,
    name,
    date,

    startDate: addDays(
      date,
      -config.beforeDays,
    ),

    endDate: addDays(
      date,
      config.afterDays,
    ),

    theme: config.theme,

    animation:
      config.animation,
  };
}

/* ======================================================
   FIND ACTIVE FESTIVAL
====================================================== */

async function findActiveFestival(
  today: string,
  year: number,
): Promise<Festival | null> {
  /*
   * --------------------------------------------------
   * 1. ONAM / THIRUVONAM
   * --------------------------------------------------
   */

  const thiruvonam =
    await getThiruvonamDate(
      year,
    );

  if (thiruvonam) {
    const config =
      FESTIVAL_THEMES.onam;

    const onam =
      buildFestival(
        "onam",
        "Thiruvonam",
        thiruvonam,
        config,
      );

    console.log(
      "Onam window:",
      JSON.stringify(onam),
    );

    if (
      today >= onam.startDate &&
      today <= onam.endDate
    ) {
      return onam;
    }
  }

  /*
   * --------------------------------------------------
   * 2. OTHER FESTIVALS
   * --------------------------------------------------
   */

  const response =
    await getIndianFestivals();

  const festivals =
    extractFestivals(
      response,
    );

  console.log(
    "General festival count:",
    festivals.length,
  );

  for (const item of festivals) {
    const name =
      getFestivalName(item);

    if (!name) {
      continue;
    }

    /*
     * Onam already handled above.
     */
    const normalized =
      normalizeName(name);

    if (
      normalized.includes("onam") ||
      normalized.includes(
        "thiruvonam",
      )
    ) {
      continue;
    }

    const config =
      getConfig(name);

    if (!config) {
      continue;
    }

    const date =
      getGenericFestivalDate(
        item,
        year,
      );

    if (!date) {
      continue;
    }

    const festival =
      buildFestival(
        normalizeName(name).replace(
          /\s+/g,
          "-",
        ),
        name,
        date,
        config,
      );

    console.log(
      "Festival check:",
      JSON.stringify(festival),
    );

    if (
      today >= festival.startDate &&
      today <= festival.endDate
    ) {
      return festival;
    }
  }

  return null;
}

/* ======================================================
   EDGE FUNCTION
====================================================== */

Deno.serve(async (req) => {
  try {
    /*
     * --------------------------------------------------
     * CORS PREFLIGHT
     * --------------------------------------------------
     *
     * supabase.functions.invoke() can trigger
     * an OPTIONS request from the browser.
     */

    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    /*
     * --------------------------------------------------
     * ALLOWED METHODS
     * --------------------------------------------------
     *
     * GET:
     *   Direct browser/curl testing.
     *
     * POST:
     *   supabase.functions.invoke()
     */

    if (
      req.method !== "GET" &&
      req.method !== "POST"
    ) {
      return new Response(
        JSON.stringify({
          error:
            "Method not allowed",
        }),
        {
          status: 405,
          headers: {
            ...corsHeaders,
            "Content-Type":
              "application/json",
          },
        },
      );
    }

    const url =
      new URL(req.url);

    /*
     * --------------------------------------------------
     * DATE
     * --------------------------------------------------
     *
     * GET:
     *
     * ?date=2026-08-21
     *
     * POST:
     *
     * {
     *   "date": "2026-08-21"
     * }
     *
     * Production:
     *
     * No date supplied -> India today.
     */

    let requestedDate =
      url.searchParams.get(
        "date",
      );

    /*
     * supabase.functions.invoke()
     * sends POST.
     *
     * Read an optional JSON body.
     */
    if (
      req.method === "POST"
    ) {
      try {
        const body =
          await req.json();

        if (
          body &&
          typeof body.date ===
            "string"
        ) {
          requestedDate =
            body.date;
        }
      } catch {
        /*
         * Empty POST body is valid.
         *
         * We simply use today's
         * India date below.
         */
      }
    }

    const today =
      requestedDate ??
      todayIndia();

    /*
     * Validate date.
     */
    if (
      !isValidDate(today)
    ) {
      return new Response(
        JSON.stringify({
          active: false,
          today,
          festival: null,
          error:
            "Invalid date. Use YYYY-MM-DD.",
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type":
              "application/json",
          },
        },
      );
    }

    const year =
      Number(
        today.slice(0, 4),
      );

    console.log(
      "Festival request:",
      JSON.stringify({
        method: req.method,
        today,
        year,
      }),
    );

    /*
     * Find active festival.
     */
    const festival =
      await findActiveFestival(
        today,
        year,
      );

    /*
     * Return successful response.
     */
    return new Response(
      JSON.stringify(
        {
          active:
            festival !== null,
          today,
          festival,
        },
        null,
        2,
      ),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type":
            "application/json",
          "Cache-Control":
            "no-store",
        },
      },
    );
  } catch (error) {
    console.error(
      "Festival detection failed:",
      error,
    );

    /*
     * Keep CORS headers even when
     * the function encounters an error.
     */
    return new Response(
      JSON.stringify(
        {
          active: false,
          festival: null,
          error:
            "Unable to determine festival",
          details:
            error instanceof Error
              ? error.message
              : String(error),
        },
        null,
        2,
      ),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type":
            "application/json",
        },
      },
    );
  }
});