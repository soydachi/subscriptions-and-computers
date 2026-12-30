# Subscriptions and computers

Your AI accounts' limits and resets, your API budgets, and every computer's load, RAM and disk, together in one panel instead of one for limits and another for computers.

![The panel with stand-in accounts and computers](preview-dark.png)

A panel for [Infinitary](https://getinfinitary.com). It reads the accounts and computers you already connected there, keeps nothing outside the app and makes no network calls.

## Install

In Infinitary, open Settings, then Community, search for "Subscriptions and computers" and add it. It docks at the top left, and you can move or remove it like any other panel.

## What it shows

- **Subscriptions**: a bar, what is left and the time to the reset for each limit of each account. Open or fold an account with a click. Up to six accounts start open; a longer list starts folded, with one small bar per limit and the lowest one in figures. A bar changes color when less than 50% is left and again when less than 20% is left.
- **Budgets**: what is left of the spending budget you gave an API account. Infinitary counts it; it is not the provider's balance. The section shows only when you have one.
- **Computers**: CPU, RAM and disk in use for each computer, and GPU on Macs with an Apple chip. A word says what matters most, such as "Heavy load" or "6 GB of disk left". Click a computer for its memory and disk in GB. From four computers on, the gauges show when you open a row.
- **Folded panel**: one line with the lowest limit and the computer in the most trouble.

Gray figures are old: over 30 minutes for an account, over two minutes for a computer. A figure Infinitary could not read says so and is never shown as zero.

The arrow keys, Home and End move between rows, and Enter opens one. Colors and fonts follow your Infinitary theme.

## Contributing

Issues and pull requests are welcome. The tests need Node.js 24 or later and no install:

```sh
node --test tests/*.mjs
```

## License

MIT. See [LICENSE](LICENSE).
