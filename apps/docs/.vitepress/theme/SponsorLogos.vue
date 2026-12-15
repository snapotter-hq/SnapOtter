<script setup lang="ts">
import { useData } from "vitepress";
import { computed } from "vue";
import {
  type FeaturedSponsor,
  getActiveFeaturedSponsors,
  partitionSponsorsByTier,
  toSponsorCard,
} from "../../../../packages/shared/src/sponsors.ts";
import { normalizeLocale, t } from "../i18n/ui.mjs";

const props = withDefaults(
  defineProps<{
    sponsors?: readonly FeaturedSponsor[];
  }>(),
  {
    sponsors: () => getActiveFeaturedSponsors(),
  },
);

const { lang } = useData();
const locale = computed(() => normalizeLocale(lang.value));
const tt = (key: string) => t(locale.value, key);

const active = computed(() => getActiveFeaturedSponsors(props.sponsors));
const tierRows = computed(() => {
  const { large, standard } = partitionSponsorsByTier(active.value);
  return [
    {
      tier: 500 as const,
      rowClass: "sponsors-row sponsors-row-large",
      cardClass: "sponsor-card sponsor-card-large",
      cards: large.map(toSponsorCard),
    },
    {
      tier: 150 as const,
      rowClass: "sponsors-row sponsors-row-standard",
      cardClass: "sponsor-card sponsor-card-standard",
      cards: standard.map(toSponsorCard),
    },
  ].filter((row) => row.cards.length > 0);
});
const sponsorPageUrl = "https://github.com/sponsors/snapotter-hq";
</script>

<template>
  <section id="sponsors" class="sponsors">
    <h2 class="sponsors-title">{{ tt("home.sponsors.title") }}</h2>
    <p class="sponsors-sub">{{ tt("home.sponsors.subtitle") }}</p>

    <template v-if="tierRows.length > 0">
      <div
        v-for="row in tierRows"
        :key="row.tier"
        :class="row.rowClass"
        :data-sponsor-tier="String(row.tier)"
      >
        <a
          v-for="card in row.cards"
          :key="card.login"
          :href="card.href"
          target="_blank"
          rel="noopener noreferrer"
          :class="[row.cardClass, { 'has-dark-logo': Boolean(card.logoDarkSrc) }]"
        >
          <img
            :src="card.logoSrc"
            :alt="card.name"
            :width="card.width"
            :height="card.height"
            class="sponsor-img-light"
            loading="lazy"
          />
          <img
            v-if="card.logoDarkSrc"
            :src="card.logoDarkSrc"
            :alt="card.name"
            :width="card.width"
            :height="card.height"
            class="sponsor-img-dark"
            loading="lazy"
          />
        </a>
      </div>

      <p class="sponsors-cta">
        <a :href="sponsorPageUrl" target="_blank" rel="noopener noreferrer">
          {{ tt("home.sponsors.cta") }}
        </a>
      </p>
    </template>

    <a
      v-else
      :href="sponsorPageUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="sponsor-empty"
    >
      <span class="sponsor-empty-title">{{ tt("home.sponsors.emptyTitle") }}</span>
      <span class="sponsor-empty-sub">{{ tt("home.sponsors.emptySubtitle") }}</span>
    </a>
  </section>
</template>

<style scoped>
.sponsors {
  margin-top: 32px;
  padding-top: 28px;
  border-top: 1px solid var(--vp-c-border);
  text-align: center;
}

.sponsors-title {
  font-family: var(--so-font-heading);
  font-size: 20px;
  font-weight: 700;
  color: var(--vp-c-text-1);
  border: 0;
  padding: 0;
  margin: 0 0 6px;
}

.sponsors-sub {
  font-size: 13.5px;
  color: var(--vp-c-text-2);
  max-width: 56ch;
  margin: 0 auto 20px;
}

.sponsors-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 14px;
}

.sponsors-row + .sponsors-row {
  margin-top: 14px;
}

.sponsor-card {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #ffffff;
  border: 1px solid var(--vp-c-border);
  border-radius: 12px;
  text-decoration: none;
  transition: border-color 0.15s, transform 0.15s;
}

.sponsor-card:hover {
  border-color: #E07832;
  transform: translateY(-2px);
}

.sponsor-card-large {
  padding: 16px 26px;
}

.sponsor-card-standard {
  padding: 12px 20px;
}

.sponsor-card-large img {
  height: 54px;
  width: auto;
  max-width: 240px;
  object-fit: contain;
}

.sponsor-card-standard img {
  height: 36px;
  width: auto;
  max-width: 160px;
  object-fit: contain;
}

.sponsor-img-dark {
  display: none;
}

:root.dark .sponsor-card.has-dark-logo {
  background: var(--vp-c-bg-soft);
}

:root.dark .sponsor-card.has-dark-logo .sponsor-img-light {
  display: none;
}

:root.dark .sponsor-card.has-dark-logo .sponsor-img-dark {
  display: block;
}

.sponsors-cta {
  margin: 18px 0 0;
  font-size: 13px;
}

.sponsors-cta a {
  color: #A85518;
  font-weight: 600;
  text-decoration: none;
}

.sponsors-cta a:hover {
  text-decoration: underline;
}

.sponsor-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  max-width: 540px;
  margin: 0 auto;
  padding: 20px 24px;
  border: 1px dashed var(--vp-c-border);
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
  text-decoration: none;
  transition: border-color 0.15s;
}

.sponsor-empty:hover {
  border-color: #E07832;
}

.sponsor-empty-title {
  font-family: var(--so-font-heading);
  font-size: 15px;
  font-weight: 700;
  color: #A85518;
}

.sponsor-empty-sub {
  font-size: 13px;
  color: var(--vp-c-text-2);
}

:root.dark .sponsors-cta a,
:root.dark .sponsor-empty-title {
  color: #F0A766;
}
</style>
