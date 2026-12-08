pub fn integer_sqrt(value: u128) -> u128 {
    value.isqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_integer_sqrt() {
        assert_eq!(integer_sqrt(0), 0);
        assert_eq!(integer_sqrt(1), 1);
        assert_eq!(integer_sqrt(16), 4);
        assert_eq!(integer_sqrt(20), 4);
        assert_eq!(integer_sqrt(100), 10);
        assert_eq!(integer_sqrt(120), 10);

        assert_eq!(integer_sqrt(u128::MAX), u64::MAX as u128);
    }
}
