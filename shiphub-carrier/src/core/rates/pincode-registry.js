const PINCODES = {
    // Kerala - South Zone
    "682001": { city: "Kochi", zone: "SOUTH" },
    "682016": { city: "Kochi", zone: "SOUTH" },
    "682020": { city: "Kochi", zone: "SOUTH" },
    "682030": { city: "Kochi", zone: "SOUTH" },
    "695001": { city: "Trivandrum", zone: "SOUTH" },
    "695014": { city: "Trivandrum", zone: "SOUTH" },

    // Kerala - Central & North Zone
    "680001": { city: "Thrissur", zone: "CENTRAL" }, // Change to "SOUTH" if your zone enum only allows SOUTH/NORTH/METRO
    "673001": { city: "Kozhikode", zone: "NORTH" },
    "673005": { city: "Kozhikode", zone: "NORTH" },

    // Metro Cities
    "560001": { city: "Bengaluru", zone: "METRO" },
    "560034": { city: "Bengaluru", zone: "METRO" },
    "600001": { city: "Chennai", zone: "METRO" },
    "500001": { city: "Hyderabad", zone: "METRO" },
    "400001": { city: "Mumbai", zone: "METRO" },
    "400053": { city: "Mumbai", zone: "METRO" },
    "411001": { city: "Pune", zone: "METRO" },
    "411014": { city: "Pune", zone: "METRO" },
    "110001": { city: "New Delhi", zone: "METRO" }
};


export function findPincode(pincode) {
    return PINCODES[pincode] ?? null;
}

export function isServiceable(pincode) {
    return Boolean(findPincode(pincode));
}

export function getPincodeZone(pincode) {
    return findPincode(pincode)?.zone ?? null;
}

export function getPincodeRegistry() {
    return Object.entries(PINCODES).map(
        ([pincode, details]) => ({
            pincode,
            ...details
        })
    );
}
