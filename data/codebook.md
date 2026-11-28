# Codebook

This codebook was used to classify the 1,000 most visited websites in the
Netherlands (Chrome UX Report, country table `country_nl`, October 2026,
popularity rank ≤ 1,000) into webshops and non-webshops. Every website
(origin) received exactly one code. The result is in `coded_sites.csv`.

## Inclusion criteria

A website was coded `INCLUDE` if it met all of the following:

1. Its main purpose is selling physical products to consumers.
2. Customers can order and pay on the site itself.
3. It has a Dutch storefront.

## Codes

| Code | Meaning | Sites |
| --- | --- | ---: |
| `INCLUDE` | Webshop that meets all inclusion criteria | 159 |
| `E1` | Not primarily a shop (news, government, banking, social media, tools, blogs, magazines, games, adult content, etc.) | 698 |
| `E2` | Only sells services, tickets, travel, gambling, subscriptions, digital goods, or prepared meals | 83 |
| `E3` | Marketplace or classifieds site where consumers sell to each other | 20 |
| `E4` | Price comparison or deal site without its own checkout | 10 |
| `E5` | Storefront aimed at another country | 15 |
| `E6` | Part of a shop that is not its storefront (login page, partner portal, mobile duplicate, members-only section) | 7 |
| `E7` | Business customers only | 3 |
| `E8` | No online ordering | 2 |
| `E9` | Adult webshop | 3 |
| | **Total** | **1,000** |

## Procedure

1. A first classification was made with the help of Claude Opus 5.5
   (Anthropic) using this codebook. Websites that could not be classified from
   their address alone were marked for manual checking.
2. The author visited every website marked for manual checking and decided
   whether it met the inclusion criteria, and checked a selection of the
   excluded websites by hand.
3. Every shop in the final sample was visited again by hand when its product
   page was chosen.