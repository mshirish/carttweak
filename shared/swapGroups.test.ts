import { describe, expect, it } from 'vitest';
import { sameKind, SWAP_GROUPS, swapGroupFor } from './swapGroups.ts';

// Product names and categories as Kroger returned them (cache, 2026-11-22 / 2026-12-18).
const cases: [description: string, categories: string[], group: string | null][] = [
  // new groups (plans/swap-quality.md Phase 4)
  ['Snickers Original Share Size Milk Chocolate Candy Bar', ['Candy', 'Candy'], 'candy'],
  ["REESE'S Milk Chocolate Peanut Butter Cups Candy Packs", ['Candy', 'Candy'], 'candy'],
  ['Skittles Original Candy Single Pack, 2.17 ounce', ['Candy', 'Candy'], 'candy'],
  ['OREO Chocolate Sandwich Cookies Family Size', ['Snacks', 'Snacks'], 'cookies'],
  ['CHIPS AHOY! Original Chocolate Chip Cookies', ['Snacks'], 'cookies'],
  ['Breyers Classics Ice Cream Natural Vanilla', ['Frozen'], 'ice_cream'],
  ["Ben & Jerry's Chocolate Fudge Brownie Pint", ['Frozen'], 'ice_cream'],
  ["Totino's™ Party Pizza Pepperoni 17g Protein Thin Crust Frozen Pizza", ['Frozen', 'Frozen'], 'frozen_pizza'],
  ['DiGiorno Frozen Pizza Rising Crust Ultimate Pepperoni Pizza Family Dinner', ['Frozen'], 'frozen_pizza'],
  ['Oscar Mayer Original Bologna Thin Sliced Lunchmeat', ['Meat & Seafood'], 'deli_meat'],
  ['Hillshire Farm Ultra Thin Sliced Honey Ham Sandwich Meat', ['Meat & Seafood'], 'deli_meat'],
  ["Kellogg's Froot Loops Original 13.2oz", ['Breakfast'], 'cereal'],
  ['Nesquik Chocolate Low-fat Milk Ready to Drink Low-fat Milk Breakfast Drink Bottle', ['Dairy'], 'flavored_milk'],
  ['Kroger® 1% Lowfat Chocolate Milk Gallon', ['Dairy', 'Dairy'], 'flavored_milk'],
  ['Kroger® White Hamburger Buns', ['Bakery'], 'buns'],
  ["Dave's Killer Bread 8 Pack Burger Buns Done Right Organic Buns", ['Natural & Organic', 'Bakery'], 'buns'],
  ['Pop-Tarts® Frosted Strawberry Cheesecake Toaster Pastries', ['Breakfast'], 'toaster_pastry'],
  ['Little Debbie® Swiss Rolls Snack Cakes Twin Pack', ['Snacks'], 'snack_cakes'],
  ['Hostess Twinkies Snack Cakes, Golden Sponge Cake with Crème Filling', ['Snacks'], 'snack_cakes'],
  ['Gatorade Fruit Punch Sports Drink Bottle', ['Beverages'], 'sports_drink'],
  ['Gatorade Zero Sugar Fruit Punch Sports Drink Bottle', ['Beverages'], 'sports_drink'],
  ['Cheetos® Crunchy Cheese Cheese Flavored Snacks', ['Snacks'], 'cheese_snacks'],
  ['Doritos Simply NKD Nacho Cheese Flavored Tortilla Chips', ['Snacks'], 'chips'],
  // existing groups: no regression
  ['Cheez-It® Original Cheese Crackers', ['Snacks'], 'crackers'],
  ["Cap'n Crunch® Original Breakfast Cereal", ['Breakfast'], 'cereal'],
  ['Kroger® Bite Size Shredded Wheat Cereal', ['Breakfast'], 'cereal'],
  ['Kroger® Mild Cheddar Shredded Cheese', ['Dairy'], 'cheese'],
  ['Private Selection® Swiss Cheese Fresh Sliced Deli Cheese', ['Deli'], 'cheese'],
  ['Kroger® 2% Reduced Fat Milk Gallon', ['Dairy'], 'milk'],
  ['Planet Oat® Dairy Free Dark Chocolate Oat Milk', ['Natural & Organic', 'Dairy', 'Dairy'], 'plant_milk'],
  ['Wonder Classic White Bread', ['Bakery'], 'bread'],
  ['Pringles® Crisps Original', ['Snacks'], 'chips'],
  ['Mountain Dew Soda 2 L', ['Beverages'], 'soda'],
  ['Maruchan Ramen® Noodle Soup, Chicken Flavor Instant Noodles', ['Canned & Packaged', 'International'], 'soup'],
  ["Stouffer's Pepperoni Pizza Mac & Cheese Frozen Meal", ['Frozen'], 'frozen_meal'],
  ['Nature Valley™ Peanut Butter Dark Chocolate Chewy Granola Bars', ['Snacks'], 'bars'],
  ['Quaker® Cookies & Cream Protein Granola Bars', ['Snacks'], 'bars'],
  ['Kroger® Honey Graham Crackers', ['Snacks'], null],
  // must stay out of any group
  ['Hillshire Farm Ham & Cheese Stuffed Croissants', ['Frozen', 'Frozen'], null],
  ['Hillshire® Snacking Small Plates Italian Dry Salami and Gouda Cheese', ['Meat & Seafood'], null],
  ['Kroger® 80/20 Ground Beef Roll 1 LB', ['Meat & Seafood'], null],
  ['Pillsbury™ Cinnamon Rolls with Cream Cheese Icing', ['Dairy'], null],
  ['Private Selection® Salmon Fresh Sushi Roll by Snowfox', ['Deli'], null],
  ['Little Debbie Oatmeal Creme Pie Ice Cream Sandwich', ['Frozen'], null],
  ["Ben & Jerry's Chocolate Fudge Brownie Ice Cream Bars", ['Frozen'], null],
  ['Barebells Cookies and Cream Protein Bar', ['Health'], 'bars'],
  ['Werthers Original Soft Vanilla Crème Caramel Candy', ['Snacks'], null],
  ['DeLallo® Italian Pizzeria-Style Pizza Sauce', ['Pasta, Sauces, Grain', 'International'], null],
];

describe('swapGroupFor', () => {
  it.each(cases)('%s → %s', (description, categories, group) => {
    expect(swapGroupFor({ description, categories })?.id ?? null).toBe(group);
  });

  it('group ids are unique and every group has search terms', () => {
    const ids = SWAP_GROUPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of SWAP_GROUPS) expect(g.searchTerms.length).toBeGreaterThan(0);
  });
});

describe('sameKind with new groups', () => {
  it('Gatorade → Gatorade Zero is same kind', () => {
    const r = sameKind(
      { description: 'Gatorade Fruit Punch Sports Drink Bottle', categories: ['Beverages'] },
      { description: 'Gatorade Zero Sugar Fruit Punch Sports Drink Bottle', categories: ['Beverages'] },
    );
    expect(r).toMatchObject({ ok: true, group: { id: 'sports_drink' } });
  });

  it('chocolate milk is not swapped for plain milk', () => {
    const r = sameKind(
      { description: 'Kroger® 1% Lowfat Chocolate Milk Gallon', categories: ['Dairy'] },
      { description: 'Kroger® 2% Reduced Fat Milk Gallon', categories: ['Dairy'] },
    );
    expect(r).toEqual({ ok: false, reason: 'different_swap_group' });
  });

  it('Cheetos are no longer treated as cheese', () => {
    const r = sameKind(
      { description: 'Cheetos® Crunchy Cheese Cheese Flavored Snacks', categories: ['Snacks'] },
      { description: 'Kroger® Mild Cheddar Shredded Cheese', categories: ['Dairy'] },
    );
    expect(r.ok).toBe(false);
  });
});
