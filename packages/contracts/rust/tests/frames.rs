//! The vectors shared with the TypeScript codec.

use ignis_contracts::{decode_frame, encode_frame, FrameError, FrameSource};
use serde_json::Value;

fn vectors(kind: &str) -> Vec<Value> {
    let all: Value = serde_json::from_str(include_str!("../../vectors/frames.json")).unwrap();
    let list = all[kind].as_array().unwrap().clone();
    assert!(!list.is_empty(), "no {kind} vectors");
    list
}

fn hex(value: &Value) -> Vec<u8> {
    let text = value.as_str().unwrap();
    assert_eq!(text.len() % 2, 0, "odd hex: {text}");
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

#[test]
fn valid_vectors_decode_and_encode() {
    for vector in vectors("valid") {
        let name = &vector["name"];
        let bytes = hex(&vector["frame"]);
        let packet = hex(&vector["packet"]);
        let byte = u8::try_from(vector["source"].as_u64().unwrap()).unwrap();
        let source = FrameSource::try_from(byte).unwrap();
        let sequence = u32::try_from(vector["sequence"].as_u64().unwrap()).unwrap();

        let frame = decode_frame(&bytes).unwrap();
        assert_eq!(frame.source, source, "{name}");
        assert_eq!(frame.sequence, sequence, "{name}");
        assert_eq!(frame.packet, packet, "{name}");
        assert_eq!(
            encode_frame(source, sequence, &packet).unwrap(),
            bytes,
            "{name}"
        );
    }
}

#[test]
fn invalid_vectors_are_rejected() {
    for vector in vectors("invalid") {
        let name = &vector["name"];
        let bytes = hex(&vector["frame"]);
        let expected = match vector["error"].as_str().unwrap() {
            "too_short" => FrameError::TooShort,
            "unknown_source" => FrameError::UnknownSource(bytes[0]),
            other => panic!("unknown error name {other}"),
        };
        assert_eq!(decode_frame(&bytes), Err(expected), "{name}");
    }
}

#[test]
fn every_other_source_byte_is_unknown() {
    for byte in 0..=u8::MAX {
        let known = [0x01, 0x02, 0x03, 0x10].contains(&byte);
        assert_eq!(FrameSource::try_from(byte).is_ok(), known, "0x{byte:02x}");
    }
}

#[test]
fn an_empty_packet_is_not_encoded() {
    assert_eq!(
        encode_frame(FrameSource::Mic, 0, &[]),
        Err(FrameError::TooShort)
    );
}
