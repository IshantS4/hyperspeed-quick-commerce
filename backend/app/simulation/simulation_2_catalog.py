PRODUCT_NAMES = {
    "SKU-001": "Whole Milk (500 mL)",
    "SKU-002": "Whole Wheat Bread (400 g)",
    "SKU-003": "Free-Range Eggs (6 pack)",
    "SKU-004": "Robusta Bananas (6 pack)",
    "SKU-005": "Sona Masoori Rice (1 kg)",
    "SKU-006": "Toor Dal (500 g)",
    "SKU-007": "Plain Curd (400 g)",
    "SKU-008": "Salted Butter (100 g)",
    "SKU-009": "Filter Coffee Powder (200 g)",
    "SKU-010": "Tender Coconut Water (300 mL)",
    "SKU-011": "Fresh Paneer (200 g)",
    "SKU-012": "Alphonso Mangoes (1 kg)",
    "SKU-013": "Rolled Oats (500 g)",
    "SKU-014": "Fresh Strawberries (250 g)",
    "SKU-015": "Multigrain Atta (1 kg)",
    "SKU-016": "Green Moong Dal (500 g)",
    "SKU-017": "Fresh Spinach (250 g)",
    "SKU-018": "Greek Yogurt (180 g)",
    "SKU-019": "Roasted Peanuts (200 g)",
    "SKU-020": "Orange Juice (1 L)",
    "SKU-021": "Tomatoes (500 g)",
    "SKU-022": "Baby Potatoes (500 g)",
    "SKU-023": "Ginger (100 g)",
    "SKU-024": "Dark Chocolate (80 g)",
}

# Synthetic checkout prices in INR. Used only for modeled sales in Simulation 2.
PRODUCT_PRICES_INR = {
    "SKU-001": 34,
    "SKU-002": 58,
    "SKU-003": 79,
    "SKU-004": 54,
    "SKU-005": 105,
    "SKU-006": 89,
    "SKU-007": 52,
    "SKU-008": 65,
    "SKU-009": 178,
    "SKU-010": 55,
    "SKU-011": 99,
    "SKU-012": 349,
    "SKU-013": 129,
    "SKU-014": 159,
    "SKU-015": 88,
    "SKU-016": 95,
    "SKU-017": 32,
    "SKU-018": 75,
    "SKU-019": 68,
    "SKU-020": 142,
    "SKU-021": 35,
    "SKU-022": 37,
    "SKU-023": 25,
    "SKU-024": 110,
}

MILK_SKU = "SKU-001"
MANGO_SKU = "SKU-012"

STORE_ASSORTMENT_EXCLUSIONS = (
    ("SKU-009", "SKU-010"),
    ("SKU-010", "SKU-011"),
    ("SKU-011", "SKU-009"),
)

RIDER_NAMES = (
    "Arjun Rao",
    "Kavya Reddy",
    "Imran Khan",
    "Meera Nair",
    "Vikram Hegde",
    "Nisha Shetty",
)
