//! Minimal, bounded parser for Steam's text KeyValues format.
use anyhow::{Result, bail};
use serde_json::{Map, Value};

enum Token {
    Open,
    Close,
    Text(String),
}

struct Parser {
    chars: Vec<char>,
    offset: usize,
}

impl Parser {
    fn token(&mut self) -> Result<Option<Token>> {
        loop {
            while self
                .chars
                .get(self.offset)
                .is_some_and(|c| c.is_whitespace() || *c == '\u{feff}')
            {
                self.offset += 1;
            }
            if self.chars.get(self.offset) == Some(&'/')
                && self.chars.get(self.offset + 1) == Some(&'/')
            {
                while self.chars.get(self.offset).is_some_and(|c| *c != '\n') {
                    self.offset += 1;
                }
            } else {
                break;
            }
        }
        let Some(&first) = self.chars.get(self.offset) else {
            return Ok(None);
        };
        self.offset += 1;
        match first {
            '{' => Ok(Some(Token::Open)),
            '}' => Ok(Some(Token::Close)),
            '"' => {
                let mut text = String::new();
                while let Some(&character) = self.chars.get(self.offset) {
                    self.offset += 1;
                    if character == '"' {
                        return Ok(Some(Token::Text(text)));
                    }
                    if character == '\\'
                        && self
                            .chars
                            .get(self.offset)
                            .is_some_and(|c| *c == '\\' || *c == '"')
                    {
                        text.push(self.chars[self.offset]);
                        self.offset += 1;
                    } else {
                        text.push(character);
                    }
                }
                bail!("Unterminated quoted value")
            }
            value => {
                let mut text = String::from(value);
                while let Some(&character) = self.chars.get(self.offset) {
                    if character.is_whitespace() || character == '{' || character == '}' {
                        break;
                    }
                    text.push(character);
                    self.offset += 1;
                }
                Ok(Some(Token::Text(text)))
            }
        }
    }

    fn object(&mut self, nested: bool, depth: usize) -> Result<Value> {
        if depth > 64 {
            bail!("KeyValues nesting is too deep");
        }
        let mut result = Map::new();
        loop {
            let key = match self.token()? {
                None if !nested => return Ok(Value::Object(result)),
                None => bail!("Missing closing brace"),
                Some(Token::Close) if nested => return Ok(Value::Object(result)),
                Some(Token::Close) => bail!("Unexpected closing brace"),
                Some(Token::Open) => bail!("Expected a key"),
                Some(Token::Text(key)) => key,
            };
            let value = match self.token()? {
                Some(Token::Open) => self.object(true, depth + 1)?,
                Some(Token::Text(value)) => Value::String(value),
                _ => bail!("Missing value for {key}"),
            };
            result.insert(key, value);
        }
    }
}

pub fn parse(text: &str) -> Result<Value> {
    Parser {
        chars: text.chars().collect(),
        offset: 0,
    }
    .object(false, 0)
}

pub fn field<'a>(object: &'a Value, key: &str) -> Option<&'a Value> {
    object
        .as_object()?
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(key))
        .map(|(_, value)| value)
}
