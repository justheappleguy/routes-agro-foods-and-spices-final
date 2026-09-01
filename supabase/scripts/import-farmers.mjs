import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import XLSX from "xlsx";
import { createClient } from "@supabase/supabase-js";

// Load .env from the project root
dotenv.config({
  path: path.resolve(process.cwd(), ".env"),
});

// Supabase credentials
const supabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL;

const supabaseServiceKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl) {
  throw new Error(
    "Missing SUPABASE_URL or VITE_SUPABASE_URL in your .env file"
  );
}

if (!supabaseServiceKey) {
  throw new Error(
    "Missing SUPABASE_SERVICE_ROLE_KEY in your .env file"
  );
}

const supabase = createClient(
  supabaseUrl,
  supabaseServiceKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

// Excel file path
const excelPath =
  process.argv[2] ||
  path.resolve(
    process.cwd(),
    "Farmer Details for Software(2).xlsx"
  );

if (!fs.existsSync(excelPath)) {
  throw new Error(
    `Excel file not found:\n${excelPath}`
  );
}

function cleanValue(value) {
  if (value === null || value === undefined) {
    return null;
  }

  const result = String(value).trim();

  return result === "" ? null : result;
}

function cleanPhone(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  let result = String(value).trim();

  // Remove Excel decimal, for example: 9876543210.0
  result = result.replace(/\.0$/, "");

  // Remove spaces, hyphens, brackets
  result = result.replace(/[\s\-()]/g, "");

  // Remove leading apostrophe if present
  result = result.replace(/^'/, "");

  return result === "" ? null : result;
}

function cleanNumber(value, defaultValue = 0) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return defaultValue;
  }

  const cleaned = String(value)
    .replace(/,/g, "")
    .replace(/[₹$]/g, "")
    .trim();

  const number = Number(cleaned);

  if (Number.isNaN(number)) {
    return defaultValue;
  }

  return number;
}

// Normalize Excel header names
function normalizeHeader(header) {
  return String(header || "")
    .toLowerCase()
    .replace(/[\s._\-\/\\]/g, "")
    .trim();
}

// Find a column regardless of capitalization or spaces
function getColumnValue(row, possibleNames) {
  const normalizedKeys = Object.keys(row).map((key) => ({
    original: key,
    normalized: normalizeHeader(key),
  }));

  for (const possibleName of possibleNames) {
    const normalizedPossible =
      normalizeHeader(possibleName);

    const found = normalizedKeys.find(
      (item) =>
        item.normalized === normalizedPossible
    );

    if (found) {
      return row[found.original];
    }
  }

  return null;
}

async function importFarmers() {
  console.log("\nReading Excel file...");
  console.log(`File: ${excelPath}`);

  const workbook = XLSX.readFile(excelPath);

  const firstSheetName =
    workbook.SheetNames[0];

  const worksheet =
    workbook.Sheets[firstSheetName];

  console.log(`Sheet: ${firstSheetName}`);

  // Read raw sheet first to inspect rows
  const rawRows = XLSX.utils.sheet_to_json(
    worksheet,
    {
      header: 1,
      defval: null,
      raw: true,
    }
  );

  console.log("\nFirst 5 Excel rows:");
  console.log(rawRows.slice(0, 5));

  // Header is expected on row 2
  let rows = XLSX.utils.sheet_to_json(
    worksheet,
    {
      range: 1,
      defval: null,
      raw: true,
    }
  );

  // If row 2 did not produce usable headers,
  // try row 1 as the header
  if (
    rows.length > 0 &&
    Object.keys(rows[0] || {}).length === 0
  ) {
    rows = XLSX.utils.sheet_to_json(
      worksheet,
      {
        range: 0,
        defval: null,
        raw: true,
      }
    );
  }

  console.log(
    `\nFound ${rows.length} data rows`
  );

  console.log("\nDetected Excel columns:");

  if (rows.length > 0) {
    console.log(
      Object.keys(rows[0])
    );

    console.log("\nFirst row data:");
    console.log(rows[0]);
  }

  const farmers = [];
  const skippedRows = [];

  for (const [index, row] of rows.entries()) {
    // Farmer name - supports multiple possible names
    const name = cleanValue(
      getColumnValue(row, [
        "Name",
        "Farmer Name",
        "FarmerName",
        "Name of Farmer",
      ])
    );

    // Phone number
    const mobile = cleanPhone(
      getColumnValue(row, [
        "Phone.no",
        "Phone No",
        "Phone Number",
        "Phone",
        "Mobile",
        "Mobile No",
        "Mobile Number",
        "Contact Number",
      ])
    );

    // Alternate number = WhatsApp number
    const whatsapp = cleanPhone(
      getColumnValue(row, [
        "Alternate no.",
        "Alternate No",
        "Alternate Number",
        "Whatsapp",
        "WhatsApp",
        "WhatsApp Number",
      ])
    );

    // Location
    const farm_location = cleanValue(
      getColumnValue(row, [
        "Location",
        "Farm Location",
        "Address",
        "Place",
      ])
    );

    // Rate per KG
    const default_rate_per_kg =
      cleanNumber(
        getColumnValue(row, [
          "Rate/kg",
          "Rate Per Kg",
          "Rate/kg ",
          "Rate",
          "Default Rate",
        ]),
        0
      );

    // Opening balance
    const previous_balance =
      cleanNumber(
        getColumnValue(row, [
          "Opening Balance",
          "OpeningBalance",
          "Balance",
          "Previous Balance",
        ]),
        0
      );

    // Name and phone are required
    if (!name || !mobile) {
      skippedRows.push({
        excelRow: index + 3,
        name,
        mobile,
        reason:
          "Missing name or phone number",
      });

      continue;
    }

    farmers.push({
      name,
      mobile,
      whatsapp,
      farm_location,
      default_rate_per_kg,
      previous_balance,
    });
  }

  console.log(
    `\nReady to import: ${farmers.length}`
  );

  if (skippedRows.length > 0) {
    console.log(
      `\nSkipped rows: ${skippedRows.length}`
    );

    console.table(
      skippedRows.slice(0, 50)
    );

    if (skippedRows.length > 50) {
      console.log(
        `Showing first 50 of ${skippedRows.length} skipped rows.`
      );
    }
  }

  // Stop if no valid farmers were found
  if (farmers.length === 0) {
    console.log(
      "\nNo valid farmers found."
    );

    console.log(
      "Check the 'Detected Excel columns' output above."
    );

    return;
  }

  // Check suspicious phone numbers
  const suspiciousPhones =
    farmers.filter(
      (farmer) =>
        farmer.mobile &&
        !/^\d{10}$/.test(farmer.mobile)
    );

  if (suspiciousPhones.length > 0) {
    console.log(
      "\nWARNING: Suspicious phone numbers found:"
    );

    console.table(
      suspiciousPhones
        .slice(0, 20)
        .map((farmer) => ({
          name: farmer.name,
          mobile: farmer.mobile,
        }))
    );
  }

  console.log(
    "\nStarting Supabase import..."
  );

  const batchSize = 50;

  for (
    let i = 0;
    i < farmers.length;
    i += batchSize
  ) {
    const batch = farmers.slice(
      i,
      i + batchSize
    );

    const { error } = await supabase
      .from("farmers")
      .upsert(batch, {
        onConflict: "mobile",
      });

    if (error) {
      console.error(
        `\nError importing batch ${
          Math.floor(i / batchSize) + 1
        }:`
      );

      console.error(error);

      throw error;
    }

    console.log(
      `Imported ${Math.min(
        i + batchSize,
        farmers.length
      )}/${farmers.length}`
    );
  }

  console.log(
    "\n================================="
  );

  console.log(
    `SUCCESS! ${farmers.length} farmers imported.`
  );

  console.log(
    "=================================\n"
  );
}

importFarmers().catch((error) => {
  console.error("\nIMPORT FAILED:");
  console.error(error);
  process.exit(1);
});