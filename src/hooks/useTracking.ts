import { useState, useCallback, useMemo } from "react";
import type { ViewMode, ShipmentFilter } from "@/components/tracking/TrackingSidebar";
import { useLaneWatch } from "@/hooks/useLaneWatch";
import { toIncident, toShipmentRisk } from "@/lib/lanewatch/trackingBridge";
import { trackingSummary } from "@/lib/controlTower";

export interface Shipment {
  id: string;
  containerId: string;
  rfNumber?: string;
  carrier: {
    code: string;
    name: string;
  };
  origin: {
    port: string;
    country: string;
    countryCode: string;
  };
  destination: {
    port: string;
    country: string;
    countryCode: string;
  };
  consignee: string;
  carrierEta?: string;
  prediction?: {
    daysLate: number;
  };
  status: "yet-to-start" | "in-transit" | "delayed" | "completed";
  isNew: boolean;
  progress: {
    emptyPickup: boolean;
    gateIn: boolean;
    origin: boolean;
    transhipment: { current: number; total: number };
    destination: boolean;
    gateOut: boolean;
    emptyReturn: boolean;
  };
  alert?: string;
  createdAt: Date;
  updatedAt: Date;
  /** Defaults to ocean. */
  mode?: "ocean" | "air";
  cargoValue?: { amount: number; currency: string };
  /** Set by the LaneWatch engine when a live incident touches this shipment. */
  laneWatch?: {
    status: "ACT_NOW" | "WATCH";
    eventId: string;
    label: string;
    text: string;
    trackingUrl: string;
    alertedAt: string | null;
  };
  /** The LaneWatch strip was marked as read. The shipment still counts as at risk. */
  laneWatchRead?: boolean;
}

/** Optional details captured when a shipment is added by hand or by upload. */
export interface AddShipmentDetails {
  mode?: "ocean" | "air";
  origin?: string;
  destination?: string;
  consignee?: string;
  cargoValue?: number;
  currency?: string;
  whatsapp?: string;
  email?: string;
}

export type IncidentCategory = "weather" | "conflict" | "port-congestion" | "labor-strike" | "geopolitical" | "infrastructure" | "piracy" | "pandemic";
export type IncidentSeverity = "critical" | "high" | "medium" | "low";

export interface Incident {
  id: string;
  title: string;
  description: string;
  date: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  affectedRegions: string[]; // Country codes or region names
  affectedPorts: string[];
  affectedRoutes: string[]; // e.g., "Asia-Europe", "Trans-Pacific"
  impactedCount: number;
  impactedShipmentIds: string[];
  source: string;
  sourceUrl?: string;
  isRead: boolean;
  estimatedDelayDays?: number;
  /** Present on incidents that come from the LaneWatch engine. */
  laneWatchStatus?: "ACT_NOW" | "WATCH";
  eventId?: string;
  valueAtRisk?: number;
  delayWindowText?: string;
  confirmationText?: string;
  alertSummary?: string;
}

export type TimeFilter = "24h" | "7d" | "30d" | "3m" | "6m" | "1y";
export type SortOption = "a-z" | "z-a" | "newest" | "oldest" | "eta-earliest" | "eta-latest";

const mockShipments: Shipment[] = [
  {
    id: "1",
    containerId: "TRHU6873407",
    rfNumber: undefined,
    carrier: { code: "MSCU", name: "MSC" },
    origin: { port: "Ennore, India, INENR", country: "India", countryCode: "IN" },
    destination: { port: "Chicago, USA, USCHI", country: "USA", countryCode: "US" },
    consignee: "Demo_Con...",
    carrierEta: undefined,
    prediction: { daysLate: 13 },
    status: "in-transit",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 2 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    alert: "Carrier ETA Delayed by 1 day for New York, US. Old Carrier ETA: 2026-10-28 to New Carrier ETA: 2026-10-29.",
    createdAt: new Date("2026-09-10"),
    updatedAt: new Date("2026-10-30"),
  },
  {
    id: "2",
    containerId: "MEDUKJ783019",
    rfNumber: undefined,
    carrier: { code: "MSCU", name: "MSC" },
    origin: { port: "Rotterdam, Netherlands", country: "Netherlands", countryCode: "NL" },
    destination: { port: "Kampala, Uganda, UGKL", country: "Uganda", countryCode: "UG" },
    consignee: "Demo_Con...",
    carrierEta: undefined,
    prediction: { daysLate: 11 },
    status: "in-transit",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 2 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    alert: "Carrier ETA Pre-poned by 1 day for Mombasa, KE. Old Carrier ETA: 2026-11-14 to New Carrier ETA: 2026-11-13.",
    createdAt: new Date("2026-09-08"),
    updatedAt: new Date("2026-10-30"),
  },
  {
    id: "3",
    containerId: "CXRU1542167",
    rfNumber: undefined,
    carrier: { code: "MSCU", name: "MSC" },
    origin: { port: "JNPT (Nhava Sheva), Mumbai", country: "India", countryCode: "IN" },
    destination: { port: "New York, USA, USNYC", country: "USA", countryCode: "US" },
    consignee: "Demo_Con...",
    carrierEta: "12 Nov 2026",
    prediction: { daysLate: 2 },
    status: "delayed",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 2 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-09-05"),
    updatedAt: new Date("2026-10-29"),
  },
  {
    id: "4",
    containerId: "HLBU2847592",
    rfNumber: "RF-2026-001",
    carrier: { code: "HLCU", name: "Hapag-Lloyd" },
    origin: { port: "Shanghai, China", country: "China", countryCode: "CN" },
    destination: { port: "Hamburg, Germany", country: "Germany", countryCode: "DE" },
    consignee: "Freight_Co...",
    carrierEta: "18 Nov 2026",
    prediction: { daysLate: 0 },
    status: "yet-to-start",
    progress: {
      emptyPickup: false,
      gateIn: false,
      origin: false,
      transhipment: { current: 0, total: 1 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    isNew: false,
    createdAt: new Date("2026-10-01"),
    updatedAt: new Date("2026-10-28"),
  },
  {
    id: "5",
    containerId: "EGLV3948271",
    rfNumber: "RF-2026-002",
    carrier: { code: "EGLV", name: "Evergreen" },
    origin: { port: "Singapore", country: "Singapore", countryCode: "SG" },
    destination: { port: "Dubai, UAE", country: "UAE", countryCode: "AE" },
    consignee: "Global_Im...",
    carrierEta: "24 Oct 2026",
    prediction: { daysLate: 0 },
    status: "completed",
    isNew: false,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 0 },
      destination: true,
      gateOut: true,
      emptyReturn: true,
    },
    createdAt: new Date("2026-09-15"),
    updatedAt: new Date("2026-10-24"),
  },
  {
    id: "6",
    containerId: "OOLU9283746",
    rfNumber: "RF-2026-003",
    carrier: { code: "OOLU", name: "OOCL" },
    origin: { port: "Busan, South Korea", country: "South Korea", countryCode: "KR" },
    destination: { port: "Los Angeles, USA", country: "USA", countryCode: "US" },
    consignee: "West_Coast...",
    carrierEta: "30 Nov 2026",
    prediction: { daysLate: 0 },
    status: "yet-to-start",
    isNew: false,
    progress: {
      emptyPickup: false,
      gateIn: false,
      origin: false,
      transhipment: { current: 0, total: 0 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-10-12"),
    updatedAt: new Date("2026-10-30"),
  },
  {
    id: "7",
    containerId: "MAEU7728193",
    rfNumber: "RF-2026-004",
    carrier: { code: "MAEU", name: "Maersk" },
    origin: { port: "Yokohama, Japan", country: "Japan", countryCode: "JP" },
    destination: { port: "Long Beach, USA", country: "USA", countryCode: "US" },
    consignee: "Pacific_Tr...",
    carrierEta: "22 Nov 2026",
    prediction: { daysLate: 0 },
    status: "in-transit",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 1, total: 1 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-09-20"),
    updatedAt: new Date("2026-10-27"),
  },
  {
    id: "8",
    containerId: "CMAU4429187",
    rfNumber: "RF-2026-005",
    carrier: { code: "CMAU", name: "CMA CGM" },
    origin: { port: "Le Havre, France", country: "France", countryCode: "FR" },
    destination: { port: "Santos, Brazil", country: "Brazil", countryCode: "BR" },
    consignee: "LatAm_Imp...",
    carrierEta: "14 Nov 2026",
    prediction: { daysLate: 4 },
    status: "delayed",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 1 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    alert: "Vessel delayed at Algeciras transhipment hub due to port congestion. New ETA: 14 Nov 2026.",
    createdAt: new Date("2026-09-15"),
    updatedAt: new Date("2026-10-30"),
  },
  {
    id: "9",
    containerId: "ONEU5583092",
    rfNumber: "RF-2026-006",
    carrier: { code: "ONEU", name: "ONE" },
    origin: { port: "Ho Chi Minh City, Vietnam", country: "Vietnam", countryCode: "VN" },
    destination: { port: "Felixstowe, UK", country: "United Kingdom", countryCode: "UK" },
    consignee: "BritRetail...",
    carrierEta: "12 Dec 2026",
    prediction: { daysLate: 0 },
    status: "yet-to-start",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: false,
      origin: false,
      transhipment: { current: 0, total: 2 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-10-05"),
    updatedAt: new Date("2026-10-30"),
  },
  {
    id: "10",
    containerId: "ZIMU3041826",
    rfNumber: "RF-2026-007",
    carrier: { code: "ZIMU", name: "ZIM" },
    origin: { port: "Haifa, Israel", country: "Israel", countryCode: "IL" },
    destination: { port: "Savannah, USA", country: "USA", countryCode: "US" },
    consignee: "EastCoast...",
    carrierEta: "20 Oct 2026",
    prediction: { daysLate: 0 },
    status: "completed",
    isNew: false,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 1, total: 1 },
      destination: true,
      gateOut: true,
      emptyReturn: true,
    },
    createdAt: new Date("2026-08-28"),
    updatedAt: new Date("2026-10-20"),
  },
  {
    id: "lw-1",
    containerId: "MSKU7741026",
    rfNumber: "RF-2026-011",
    carrier: { code: "MSKU", name: "Demo Line" },
    origin: { port: "Delhi ICD via Nhava Sheva", country: "India", countryCode: "IN" },
    destination: { port: "Jebel Ali", country: "UAE", countryCode: "AE" },
    consignee: "Gulf Pharma Trading",
    carrierEta: "14 Dec 2026",
    prediction: { daysLate: 5 },
    status: "delayed",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 0 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-12-03"),
    updatedAt: new Date("2026-12-08"),
    mode: "ocean",
    cargoValue: { amount: 186400, currency: "USD" },
  },
  {
    id: "lw-2",
    containerId: "TGHU5520913",
    rfNumber: "RF-2026-012",
    carrier: { code: "TGHU", name: "Demo Line" },
    origin: { port: "Mundra", country: "India", countryCode: "IN" },
    destination: { port: "Jebel Ali", country: "UAE", countryCode: "AE" },
    consignee: "Al Noor Foods",
    carrierEta: "11 Dec 2026",
    prediction: { daysLate: 4 },
    status: "delayed",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 0 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-12-02"),
    updatedAt: new Date("2026-12-08"),
    mode: "ocean",
    cargoValue: { amount: 128200, currency: "USD" },
  },
  {
    id: "lw-3",
    containerId: "OOLU8842310",
    rfNumber: "RF-2026-013",
    carrier: { code: "OOLU", name: "Demo Line" },
    origin: { port: "Nhava Sheva", country: "India", countryCode: "IN" },
    destination: { port: "Dammam", country: "Saudi Arabia", countryCode: "SA" },
    consignee: "Gulf Pharma Trading",
    carrierEta: "16 Dec 2026",
    prediction: { daysLate: 5 },
    status: "delayed",
    isNew: true,
    progress: {
      emptyPickup: true,
      gateIn: true,
      origin: true,
      transhipment: { current: 0, total: 0 },
      destination: false,
      gateOut: false,
      emptyReturn: false,
    },
    createdAt: new Date("2026-12-04"),
    updatedAt: new Date("2026-12-08"),
    mode: "ocean",
    cargoValue: { amount: 98000, currency: "USD" },
  },
];

/** Illustrative cargo values for the older sample shipments. */
const SAMPLE_CARGO_VALUES: Record<string, number> = {
  TRHU6873407: 142000, MEDUKJ783019: 88500, CXRU1542167: 213400, HLBU2847592: 96000, EGLV3948271: 71200,
  OOLU9283746: 64800, MAEU7728193: 158900, CMAU4429187: 119300, ONEU5583092: 83600, ZIMU3041826: 54700,
};

const USER_SHIPMENTS_KEY = "daistrix.tracking.user.v1";

function loadUserShipments(): Shipment[] {
  try {
    const raw = localStorage.getItem(USER_SHIPMENTS_KEY);
    if (!raw) return [];
    return (JSON.parse(raw) as Shipment[]).map((s) => ({ ...s, createdAt: new Date(s.createdAt), updatedAt: new Date(s.updatedAt) }));
  } catch {
    return [];
  }
}

function saveUserShipments(rows: Shipment[]) {
  try { localStorage.setItem(USER_SHIPMENTS_KEY, JSON.stringify(rows)); } catch { /* storage unavailable */ }
}

function initialShipments(): Shipment[] {
  const seeded = mockShipments.map((s) =>
    s.cargoValue || !SAMPLE_CARGO_VALUES[s.containerId]
      ? s
      : { ...s, cargoValue: { amount: SAMPLE_CARGO_VALUES[s.containerId], currency: "USD" } },
  );
  return [...loadUserShipments(), ...seeded];
}

const countryFromLabel = (label: string) => {
  const m = label.match(/,\s*([^,(]+?)\s*(?:\(([A-Z]{2})[A-Z]{3}\))?$/);
  return { country: m?.[1]?.trim() || "Unknown", countryCode: m?.[2] || "XX" };
};

// Global news incidents that can affect shipments
const mockGlobalIncidents: Incident[] = [
  {
    id: "inc-1",
    title: "Red Sea Crisis: Houthi Attacks Force Ships to Reroute via Cape of Good Hope",
    description: "Ongoing Houthi rebel attacks on commercial vessels in the Red Sea have forced major shipping lines to divert around Africa, adding 10-14 days to Asia-Europe routes. Insurance costs have surged 300%.",
    date: "28 Oct 2026",
    category: "conflict",
    severity: "critical",
    affectedRegions: ["YE", "SA", "EG", "DJ", "ER"],
    affectedPorts: ["Jeddah", "Aden", "Djibouti", "Port Said", "Suez"],
    affectedRoutes: ["Asia-Europe", "Asia-Mediterranean", "Indian Ocean"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "Reuters",
    sourceUrl: "https://reuters.com",
    isRead: false,
    estimatedDelayDays: 12,
  },
  {
    id: "inc-2",
    title: "Severe Winter Storm Hits Northern Europe, Port Operations Suspended",
    description: "Storm Éowyn has caused widespread disruption across UK and Northern European ports. Hamburg and Rotterdam have suspended operations for 48 hours due to dangerous wind conditions.",
    date: "27 Oct 2026",
    category: "weather",
    severity: "high",
    affectedRegions: ["DE", "NL", "GB", "BE", "DK"],
    affectedPorts: ["Rotterdam", "Hamburg", "Antwerp", "Felixstowe", "Southampton"],
    affectedRoutes: ["Trans-Atlantic", "Asia-Europe"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "BBC News",
    sourceUrl: "https://bbc.com",
    isRead: false,
    estimatedDelayDays: 3,
  },
  {
    id: "inc-3",
    title: "Panama Canal Drought: Transit Slots Reduced by 40%",
    description: "Unprecedented drought conditions have lowered water levels in Gatun Lake, forcing the Panama Canal Authority to reduce daily vessel transits from 36 to 22. Wait times have extended to 21 days.",
    date: "26 Oct 2026",
    category: "infrastructure",
    severity: "critical",
    affectedRegions: ["PA", "US", "CN", "JP", "KR"],
    affectedPorts: ["Panama City", "Colon", "Los Angeles", "Long Beach", "New York"],
    affectedRoutes: ["Trans-Pacific", "Asia-US East Coast"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "Wall Street Journal",
    sourceUrl: "https://wsj.com",
    isRead: false,
    estimatedDelayDays: 7,
  },
  {
    id: "inc-4",
    title: "Dockworkers Strike at US West Coast Ports",
    description: "ILWU union members have initiated work stoppages at major West Coast ports including Los Angeles, Long Beach, and Oakland. Negotiations over automation remain stalled.",
    date: "25 Oct 2026",
    category: "labor-strike",
    severity: "high",
    affectedRegions: ["US"],
    affectedPorts: ["Los Angeles", "Long Beach", "Oakland", "Seattle", "Tacoma"],
    affectedRoutes: ["Trans-Pacific", "Asia-Americas"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "Bloomberg",
    sourceUrl: "https://bloomberg.com",
    isRead: false,
    estimatedDelayDays: 5,
  },
  {
    id: "inc-5",
    title: "China-Taiwan Tensions: Shipping Insurance Premiums Spike",
    description: "Escalating military exercises near Taiwan have caused marine insurance premiums to increase by 150% for Taiwan Strait transits. Some carriers are considering alternative routes.",
    date: "22 Oct 2026",
    category: "geopolitical",
    severity: "medium",
    affectedRegions: ["CN", "TW", "JP", "KR"],
    affectedPorts: ["Shanghai", "Ningbo", "Kaohsiung", "Taipei"],
    affectedRoutes: ["Intra-Asia", "Trans-Pacific"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "Financial Times",
    sourceUrl: "https://ft.com",
    isRead: false,
    estimatedDelayDays: 2,
  },
  {
    id: "inc-6",
    title: "Piracy Alert: Gulf of Guinea Attacks Increase",
    description: "Maritime security reports indicate a 40% increase in piracy incidents off the West African coast. Armed guards are now recommended for vessels transiting the region.",
    date: "20 Oct 2026",
    category: "piracy",
    severity: "medium",
    affectedRegions: ["NG", "GH", "CI", "TG", "BJ"],
    affectedPorts: ["Lagos", "Tema", "Abidjan", "Lome", "Cotonou"],
    affectedRoutes: ["Europe-West Africa", "Americas-West Africa"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "IMB Piracy Reporting Centre",
    sourceUrl: "https://icc-ccs.org",
    isRead: false,
    estimatedDelayDays: 1,
  },
  {
    id: "inc-7",
    title: "Singapore Port Congestion: Vessel Waiting Times at 7 Days",
    description: "Record container volumes and yard congestion at Port of Singapore have pushed vessel waiting times to 7 days. The port is implementing emergency measures to clear backlogs.",
    date: "18 Oct 2026",
    category: "port-congestion",
    severity: "high",
    affectedRegions: ["SG", "MY", "ID"],
    affectedPorts: ["Singapore", "Port Klang", "Tanjung Pelepas"],
    affectedRoutes: ["Intra-Asia", "Asia-Europe", "Asia-Oceania"],
    impactedCount: 0,
    impactedShipmentIds: [],
    source: "Lloyd's List",
    sourceUrl: "https://lloydslist.com",
    isRead: false,
    estimatedDelayDays: 4,
  },
];

// Helper to match incidents to shipments
function matchIncidentsToShipments(incidents: Incident[], shipments: Shipment[]): Incident[] {
  return incidents.map(incident => {
    const impactedShipmentIds: string[] = [];
    
    shipments.forEach(shipment => {
      // Check if shipment origin/destination matches affected regions
      const originMatch = incident.affectedRegions.includes(shipment.origin.countryCode) ||
        incident.affectedPorts.some(port => 
          shipment.origin.port.toLowerCase().includes(port.toLowerCase())
        );
      
      const destMatch = incident.affectedRegions.includes(shipment.destination.countryCode) ||
        incident.affectedPorts.some(port => 
          shipment.destination.port.toLowerCase().includes(port.toLowerCase())
        );
      
      // Check route matches (simplified matching)
      const routeMatch = incident.affectedRoutes.some(route => {
        const routeLower = route.toLowerCase();
        const originCountry = shipment.origin.country.toLowerCase();
        const destCountry = shipment.destination.country.toLowerCase();
        
        if (routeLower.includes("asia") && (originCountry.includes("india") || originCountry.includes("china") || originCountry.includes("singapore") || originCountry.includes("korea"))) return true;
        if (routeLower.includes("europe") && (destCountry.includes("germany") || destCountry.includes("netherlands") || originCountry.includes("netherlands"))) return true;
        if (routeLower.includes("trans-pacific") && (destCountry.includes("usa") || destCountry.includes("us"))) return true;
        if (routeLower.includes("trans-atlantic") && (destCountry.includes("usa") || destCountry.includes("us"))) return true;
        
        return false;
      });
      
      if ((originMatch || destMatch || routeMatch) && shipment.status !== "completed") {
        impactedShipmentIds.push(shipment.id);
      }
    });
    
    return {
      ...incident,
      impactedShipmentIds,
      impactedCount: impactedShipmentIds.length,
    };
  }).filter(incident => incident.impactedCount > 0);
}

export function useTracking() {
  // State
  const laneWatch = useLaneWatch();
  const [rawShipments, setShipments] = useState<Shipment[]>(initialShipments);
  const [readLaneWatchIds, setReadLaneWatchIds] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("3m");
  const [shipmentFilter, setShipmentFilter] = useState<ShipmentFilter>("all");
  const [sortOption, setSortOption] = useState<SortOption>("z-a");
  const [showDelayed, setShowDelayed] = useState(false);
  const [showLast24Hours, setShowLast24Hours] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedShipment, setSelectedShipment] = useState<Shipment | null>(null);
  const [isAddShipmentOpen, setIsAddShipmentOpen] = useState(false);
  const [isBulkUploadOpen, setIsBulkUploadOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [dismissedIncidentIds, setDismissedIncidentIds] = useState<string[]>([]);

  // LaneWatch is the engine: every shipment a live incident touches carries its strip.
  const { liveRiskByShipment, liveWarnings, getShipmentByContainer, messages: laneWatchMessages } = laneWatch;
  const shipments = useMemo(() => rawShipments.map((s) => {
    if (s.status === "completed") return s;
    const tracked = getShipmentByContainer(s.containerId);
    const risk = tracked ? liveRiskByShipment.get(tracked.id) : undefined;
    if (!tracked || !risk) return s;
    return {
      ...s,
      cargoValue: s.cargoValue ?? tracked.cargoValue,
      laneWatch: toShipmentRisk(tracked, risk.event, risk.verdict, { baseUrl: window.location.origin, messages: laneWatchMessages }),
      laneWatchRead: readLaneWatchIds.includes(s.id),
    };
  }), [rawShipments, getShipmentByContainer, liveRiskByShipment, laneWatchMessages, readLaneWatchIds]);

  // LaneWatch incidents first (act-now, then watch), then the existing global matching.
  const incidents = useMemo(() => {
    const fromLaneWatch = liveWarnings.flatMap((w) => {
      const rows = shipments.filter((s) => s.laneWatch?.eventId === w.event.id);
      if (rows.length === 0) return [];
      const containers = new Set(rows.map((s) => s.containerId));
      return [toIncident(w.event, w.verdict, {
        shipments: w.shipments.filter((s) => containers.has(s.transportDoc)),
        messages: laneWatchMessages,
        trackingIds: rows.map((s) => s.id),
      })];
    });
    const matched = matchIncidentsToShipments(mockGlobalIncidents, shipments);
    return [...fromLaneWatch, ...matched].map(inc => ({
      ...inc,
      isRead: dismissedIncidentIds.includes(inc.id),
    }));
  }, [shipments, liveWarnings, laneWatchMessages, dismissedIncidentIds]);

  // Computed values
  const filteredShipments = useMemo(() => {
    let result = [...shipments];

    // Apply shipment filter
    if (shipmentFilter !== "all") {
      result = result.filter((s) => {
        if (shipmentFilter === "in-transit") return s.status === "in-transit";
        if (shipmentFilter === "completed") return s.status === "completed";
        if (shipmentFilter === "delayed") return s.status === "delayed";
        if (shipmentFilter === "yet-to-start") return s.status === "yet-to-start";
        if (shipmentFilter === "archived") return false;
        if (shipmentFilter === "invalid") return false;
        if (shipmentFilter === "action-required") return !!s.alert;
        if (shipmentFilter === "lanewatch-risk") return !!s.laneWatch;
        return true;
      });
    }

    // Apply delayed filter
    if (showDelayed) {
      result = result.filter((s) => s.status === "delayed");
    }

    // Apply last 24 hours filter
    if (showLast24Hours) {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      result = result.filter((s) => s.updatedAt >= yesterday);
    }

    // Apply search
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (s) =>
          s.containerId.toLowerCase().includes(query) ||
          (s.rfNumber && s.rfNumber.toLowerCase().includes(query)) ||
          s.carrier.name.toLowerCase().includes(query) ||
          s.consignee.toLowerCase().includes(query)
      );
    }

    // Apply time filter
    const now = new Date();
    const filterDays: Record<TimeFilter, number> = {
      "24h": 1,
      "7d": 7,
      "30d": 30,
      "3m": 90,
      "6m": 180,
      "1y": 365,
    };
    const cutoffDate = new Date(now.getTime() - filterDays[timeFilter] * 24 * 60 * 60 * 1000);
    result = result.filter((s) => s.createdAt >= cutoffDate);

    // Apply sorting
    result.sort((a, b) => {
      switch (sortOption) {
        case "a-z":
          return a.containerId.localeCompare(b.containerId);
        case "z-a":
          return b.containerId.localeCompare(a.containerId);
        case "newest":
          return b.createdAt.getTime() - a.createdAt.getTime();
        case "oldest":
          return a.createdAt.getTime() - b.createdAt.getTime();
        case "eta-earliest":
          return (a.carrierEta || "").localeCompare(b.carrierEta || "");
        case "eta-latest":
          return (b.carrierEta || "").localeCompare(a.carrierEta || "");
        default:
          return 0;
      }
    });

    return result;
  }, [shipments, shipmentFilter, showDelayed, showLast24Hours, searchQuery, timeFilter, sortOption]);

  const stats = useMemo(() => {
    return {
      all: shipments.length,
      yetToStart: shipments.filter((s) => s.status === "yet-to-start").length,
      inTransit: shipments.filter((s) => s.status === "in-transit").length,
      completed: shipments.filter((s) => s.status === "completed").length,
      archived: 0,
      invalid: 0,
      actionRequired: shipments.filter((s) => !!s.alert).length,
      delayed: shipments.filter((s) => s.status === "delayed").length,
      laneWatchRisk: shipments.filter((s) => !!s.laneWatch).length,
    };
  }, [shipments]);

  // Numbers for the strip above the list and for the Control Tower.
  const summary = useMemo(() => trackingSummary(shipments), [shipments]);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (shipmentFilter !== "all") count++;
    if (showDelayed) count++;
    if (showLast24Hours) count++;
    if (searchQuery) count++;
    return count;
  }, [shipmentFilter, showDelayed, showLast24Hours, searchQuery]);

  const unreadIncidents = useMemo(() => {
    return incidents.filter((i) => !i.isRead);
  }, [incidents]);

  // Actions
  const { addUserShipment } = laneWatch;
  const addShipment = useCallback((containerId: string, carrier: string, details: AddShipmentDetails = {}) => {
    const carrierMap: Record<string, { code: string; name: string }> = {
      mscu: { code: "MSCU", name: "MSC Mediterranean Shipping Company" },
      maeu: { code: "MAEU", name: "Maersk Line" },
      hlcu: { code: "HLCU", name: "Hapag-Lloyd" },
      cmdu: { code: "CMDU", name: "CMA CGM" },
      eglv: { code: "EGLV", name: "Evergreen" },
      cosu: { code: "COSU", name: "COSCO" },
    };

    const newShipment: Shipment = {
      id: Date.now().toString(),
      containerId,
      rfNumber: `RF${Math.floor(Math.random() * 100000)}`,
      carrier: carrierMap[carrier] || { code: carrier.toUpperCase(), name: carrier },
      origin: details.origin ? { port: details.origin, ...countryFromLabel(details.origin) } : { port: "Unknown", country: "Unknown", countryCode: "XX" },
      destination: details.destination ? { port: details.destination, ...countryFromLabel(details.destination) } : { port: "Unknown", country: "Unknown", countryCode: "XX" },
      consignee: details.consignee || "TBD",
      mode: details.mode ?? "ocean",
      cargoValue: details.cargoValue && details.cargoValue > 0
        ? { amount: details.cargoValue, currency: details.currency || "USD" }
        : undefined,
      carrierEta: undefined,
      prediction: { daysLate: 0 },
      status: "yet-to-start",
      isNew: true,
      progress: {
        emptyPickup: false,
        gateIn: false,
        origin: false,
        transhipment: { current: 0, total: 0 },
        destination: false,
        gateOut: false,
        emptyReturn: false,
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    setShipments((prev) => {
      const next = [newShipment, ...prev];
      saveUserShipments(next.filter((s) => !mockShipments.some((m) => m.id === s.id)));
      return next;
    });
    // LaneWatch watches it from now on: corridors are inferred from the port pair.
    addUserShipment({
      container: containerId,
      carrier: newShipment.carrier.name,
      mode: newShipment.mode,
      origin: details.origin || "Unknown",
      destination: details.destination || "Unknown",
      consigneeName: details.consignee,
      cargoValue: newShipment.cargoValue,
      whatsapp: details.whatsapp,
      email: details.email,
    });
    return newShipment;
  }, [addUserShipment]);

  const markLaneWatchRead = useCallback((shipmentId: string) => {
    setReadLaneWatchIds((prev) => (prev.includes(shipmentId) ? prev : [...prev, shipmentId]));
  }, []);

  const markAlertAsRead = useCallback((shipmentId: string) => {
    setShipments((prev) =>
      prev.map((s) => (s.id === shipmentId ? { ...s, alert: undefined } : s))
    );
  }, []);

  const markIncidentAsRead = useCallback((incidentId: string) => {
    setDismissedIncidentIds((prev) => [...prev, incidentId]);
  }, []);

  const resetFilters = useCallback(() => {
    setShipmentFilter("all");
    setShowDelayed(false);
    setShowLast24Hours(false);
    setSearchQuery("");
    setTimeFilter("3m");
    setSortOption("z-a");
  }, []);

  const exportData = useCallback((format: "csv" | "excel" | "pdf") => {
    console.log(`Exporting ${filteredShipments.length} shipments as ${format}`);
    const data = filteredShipments.map((s) => ({
      containerId: s.containerId,
      rfNumber: s.rfNumber || "",
      carrier: s.carrier.name,
      origin: `${s.origin.port}, ${s.origin.country}`,
      destination: `${s.destination.port}, ${s.destination.country}`,
      consignee: s.consignee,
      eta: s.carrierEta || "N/A",
      status: s.status,
    }));
    
    if (format === "csv" && data.length > 0) {
      const headers = Object.keys(data[0]).join(",");
      const rows = data.map((row) => Object.values(row).join(",")).join("\n");
      const csv = `${headers}\n${rows}`;
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `shipments-${new Date().toISOString().split("T")[0]}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }, [filteredShipments]);

  return {
    // State
    shipments: filteredShipments,
    allShipments: shipments,
    incidents,
    unreadIncidents,
    viewMode,
    timeFilter,
    shipmentFilter,
    sortOption,
    showDelayed,
    showLast24Hours,
    searchQuery,
    selectedShipment,
    isAddShipmentOpen,
    isBulkUploadOpen,
    sidebarCollapsed,
    stats,
    summary,
    activeFiltersCount,
    
    // Setters
    setViewMode,
    setTimeFilter,
    setShipmentFilter,
    setSortOption,
    setShowDelayed,
    setShowLast24Hours,
    setSearchQuery,
    setSelectedShipment,
    setIsAddShipmentOpen,
    setIsBulkUploadOpen,
    setSidebarCollapsed,
    
    // Actions
    addShipment,
    markAlertAsRead,
    markLaneWatchRead,
    markIncidentAsRead,
    resetFilters,
    exportData,
  };
}
