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
}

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
